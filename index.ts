import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { AssistantMessage, AssistantMessageComponent, ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";

const STATUS_WIDGET_KEY = "output-clarity-status";
const TOOL_MODE_ENTRY = "output-clarity-tool-mode";
const FINAL_HEADING = /^\s*\*\*\[FINAL\] 结束总结\*\*/u;
const FINAL_HIGHLIGHT_PATCH = Symbol.for("output-clarity.final-highlight");
const TOOL_VISIBILITY_PATCH = Symbol.for("output-clarity.tool-visibility.patch");
const TOOL_VISIBILITY_STATE = Symbol.for("output-clarity.tool-visibility.state");
const OUTPUT_LABEL_MARKER = "Every user-visible progress update MUST begin";
const OUTPUT_LABEL_RULES = `# Terminal Output Labels

- Every user-visible progress update MUST begin with \`**[MODEL] 进展**\` on its own line.
- Every final response MUST begin with \`**[FINAL] 结束总结**\` on its own line.
- Keep the final response concise and separate results, verification, and unresolved risks when those sections apply.
- The terminal highlights the original completed final response in place; do not repeat the same summary elsewhere.
- NEVER use \`[FINAL]\` for progress, tool activity, or an unfinished answer.`;
const THEME_URL = new URL("./themes/output-clarity.json", import.meta.url);

type HighlightablePrototype = AssistantMessageComponent["prototype"] & {
	[FINAL_HIGHLIGHT_PATCH]?: boolean;
};
type ToolDisplayMode = "collapsed" | "expanded" | "hidden";
type StatusColor = "accent" | "success" | "warning" | "error" | "muted";


type ToolVisibilityState = { hidden: boolean };
type RenderablePrototype = {
	render(width: number): readonly string[];
} & Record<symbol, unknown>;

function installToolVisibility(pi: ExtensionAPI): ToolVisibilityState {
	const globals = globalThis as unknown as Record<symbol, unknown>;
	const existingState = globals[TOOL_VISIBILITY_STATE] as ToolVisibilityState | undefined;
	const state = existingState ?? { hidden: false };
	globals[TOOL_VISIBILITY_STATE] = state;

	for (const Component of [pi.pi.ToolExecutionComponent, pi.pi.ReadToolGroupComponent]) {
		const prototype = Component.prototype as RenderablePrototype;
		if (prototype[TOOL_VISIBILITY_PATCH] === true) continue;
		prototype[TOOL_VISIBILITY_PATCH] = true;
		const originalRender = prototype.render;
		prototype.render = function renderToolCard(width: number): readonly string[] {
			return state.hidden ? [] : originalRender.call(this, width);
		};
	}
	return state;
}

function installFinalHighlight(pi: ExtensionAPI): void {
	const { AssistantMessageComponent } = pi.pi;
	const finalMessages = new WeakSet<InstanceType<typeof AssistantMessageComponent>>();
	const latestMessages = new WeakMap<InstanceType<typeof AssistantMessageComponent>, AssistantMessage>();
	const prototype = AssistantMessageComponent.prototype as HighlightablePrototype;
	if (prototype[FINAL_HIGHLIGHT_PATCH]) return;

	prototype[FINAL_HIGHLIGHT_PATCH] = true;
	const originalUpdateContent = prototype.updateContent;
	const originalMarkFinalized = prototype.markTranscriptBlockFinalized;
	const originalRender = prototype.render;
	prototype.updateContent = function updateHighlightedContent(message, options): void {
		latestMessages.set(this, message);
		const isFinal = message.content.some(content => content.type === "text" && FINAL_HEADING.test(content.text));
		if (options?.transient !== true && isFinal) finalMessages.add(this);
		else if (!isFinal) finalMessages.delete(this);
		originalUpdateContent.call(this, message, options);
	};
	prototype.markTranscriptBlockFinalized = function markHighlightedFinal(): void {
		const message = latestMessages.get(this);
		const isFinal = message?.content.some(content => content.type === "text" && FINAL_HEADING.test(content.text)) === true;
		if (isFinal) finalMessages.add(this);
		else finalMessages.delete(this);
		originalMarkFinalized.call(this);
	};
	prototype.render = function renderHighlightedFinal(width: number): readonly string[] {
		if (!finalMessages.has(this) || width < 4) return originalRender.call(this, width);
		const innerWidth = width - 2;
		const lines = originalRender.call(this, innerWidth);
		const theme = pi.pi.theme;
		const border = theme.boxRound;
		const top = theme.fg("success", `${border.topLeft}${border.horizontal.repeat(innerWidth)}${border.topRight}`);
		const bottom = theme.fg("success", `${border.bottomLeft}${border.horizontal.repeat(innerWidth)}${border.bottomRight}`);
		const body = lines.map(line => {
			const clipped = Bun.wrapAnsi(line, innerWidth, { hard: true, wordWrap: false }).split("\n", 1)[0] ?? "";
			const filled = theme.bg(
				"customMessageBg",
				clipped + " ".repeat(Math.max(0, innerWidth - Bun.stringWidth(clipped, { countAnsiEscapeCodes: false }))),
			);
			return `${theme.fg("success", border.vertical)}${filled}${theme.fg("success", border.vertical)}`;
		});
		return [top, ...body, bottom];
	};
}

function compact(text: string | undefined, maxLength = 56): string {
	if (!text) return "";
	const normalized = text.replace(/\s+/g, " ").trim();
	return normalized.length <= maxLength ? normalized : `${normalized.slice(0, maxLength - 3)}...`;
}

function elapsed(startedAt: number): string {
	if (!startedAt) return "";
	const seconds = (Date.now() - startedAt) / 1000;
	return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`;
}

function show(ctx: ExtensionContext, label: string, message: string, color: StatusColor): void {
	if (!ctx.hasUI) return;
	ctx.ui.setWidget(
		STATUS_WIDGET_KEY,
		[`${ctx.ui.theme.fg(color, `[${label}]`)} ${message}`],
		{ placement: "aboveEditor" },
	);
}

function showReady(ctx: ExtensionContext, toolDisplayMode: ToolDisplayMode): void {
	show(
		ctx,
		"READY",
		`[MODEL] 大模型输出 | [PROCESS] 执行过程 | [FINAL] 结束总结 | 工具:${toolDisplayMode === "hidden" ? "隐藏" : toolDisplayMode === "collapsed" ? "折叠" : "展开"}`,
		"muted",
	);
}

function restoreToolDisplayMode(ctx: ExtensionContext, visibility: ToolVisibilityState): ToolDisplayMode {
	const saved = ctx.sessionManager
		.getBranch()
		.filter(entry => entry.type === "custom" && entry.customType === TOOL_MODE_ENTRY)
		.findLast(() => true);
	const mode = saved?.type === "custom" && saved.data && typeof saved.data === "object" && "mode" in saved.data
		? saved.data.mode
		: undefined;
	const restored: ToolDisplayMode = mode === "expanded" || mode === "hidden" ? mode : "collapsed";
	if (ctx.hasUI) {
		visibility.hidden = restored === "hidden";
		ctx.ui.setToolsExpanded(restored === "expanded");
	}
	return restored;
}

function setToolDisplayMode(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	visibility: ToolVisibilityState,
	mode: ToolDisplayMode,
): void {
	visibility.hidden = mode === "hidden";
	if (ctx.hasUI) ctx.ui.setToolsExpanded(mode === "expanded");
	pi.appendEntry(TOOL_MODE_ENTRY, { mode });
	const message = mode === "hidden"
		? "工具卡片已隐藏；使用 /tools-view collapsed 或 expanded 恢复"
		: mode === "expanded"
			? "工具详情已展开，按 Ctrl+O 可随时折叠"
			: "工具详情已折叠，按 Ctrl+O 可临时展开";
	show(ctx, "TOOLS", message, "success");
}

async function installTheme(pi: ExtensionAPI, ctx: ExtensionContext): Promise<void> {
	const themeDir = join(pi.pi.getAgentDir(), "themes");
	const themePath = join(themeDir, "output-clarity.json");
	await mkdir(themeDir, { recursive: true });
	await Bun.write(themePath, Bun.file(THEME_URL));
	if (!ctx.hasUI) return;

	const result = await ctx.ui.setTheme("output-clarity");
	if (!result.success) {
		ctx.ui.notify(`主题已安装，但无法启用: ${result.error ?? "未知错误"}`, "warning");
		return;
	}
	ctx.ui.notify("已安装并启用 output-clarity 主题。要持久使用，请运行: omp config set theme.dark output-clarity", "info");
}

export default function outputClarity(pi: ExtensionAPI): void {
	let startedAt = 0;
	let toolCalls = 0;
	let toolDisplayMode: ToolDisplayMode = "collapsed";

	pi.setLabel("Output Clarity");
	installFinalHighlight(pi);
	const toolVisibility = installToolVisibility(pi);

	pi.on("before_agent_start", event => {
		if (event.systemPrompt.some(block => block.includes(OUTPUT_LABEL_MARKER))) return;
		return { systemPrompt: [...event.systemPrompt, OUTPUT_LABEL_RULES] };
	});

	pi.registerCommand("tools-view", {
		description: "隐藏、折叠或展开工具执行卡片",
		getArgumentCompletions: prefix => ["hidden", "collapsed", "expanded"]
			.filter(value => value.startsWith(prefix))
			.map(value => ({ value, label: value })),
		handler: async (args, ctx) => {
			const requested = args.trim();
			if (requested === "hidden" || requested === "collapsed" || requested === "expanded") {
				toolDisplayMode = requested;
				setToolDisplayMode(pi, ctx, toolVisibility, requested);
				return;
			}
			if (!ctx.hasUI) return;
			const selected = await ctx.ui.select("工具执行卡片", [
				{ label: "hidden", description: "隐藏 - 不显示工具参数和输出卡片，工具仍正常执行。" },
				{ label: "collapsed", description: "折叠 - 只显示摘要，需要时按 Ctrl+O 展开全部工具。" },
				{ label: "expanded", description: "展开 - 显示完整工具参数和输出。" },
			]);
			if (selected === "hidden" || selected === "collapsed" || selected === "expanded") {
				toolDisplayMode = selected;
				setToolDisplayMode(pi, ctx, toolVisibility, selected);
			}
		},
	});

	pi.registerCommand("output-clarity-theme", {
		description: "安装并启用可选的 output-clarity 高对比主题",
		handler: async (_args, ctx) => {
			try {
				await installTheme(pi, ctx);
			} catch (error) {
				if (ctx.hasUI) ctx.ui.notify(`主题安装失败: ${error instanceof Error ? error.message : String(error)}`, "error");
			}
		},
	});

	pi.on("session_start", (_event, ctx) => {
		startedAt = 0;
		toolCalls = 0;
		toolDisplayMode = restoreToolDisplayMode(ctx, toolVisibility);
		showReady(ctx, toolDisplayMode);
	});

	pi.on("session_switch", (_event, ctx) => {
		startedAt = 0;
		toolCalls = 0;
		toolDisplayMode = restoreToolDisplayMode(ctx, toolVisibility);
		showReady(ctx, toolDisplayMode);
	});

	pi.on("agent_start", (_event, ctx) => {
		startedAt = Date.now();
		toolCalls = 0;
		if (ctx.hasUI) ctx.ui.setWorkingMessage("[PROCESS] 大模型正在处理");
		show(ctx, "PROCESS", "大模型正在处理，工具调用会显示为独立卡片", "accent");
	});

	pi.on("message_start", (event, ctx) => {
		if (event.message.role !== "assistant") return;
		show(ctx, "MODEL", "以下流式文字来自大模型，等待 [DONE] 后再视为结束", "accent");
	});

	pi.on("tool_execution_start", (event, ctx) => {
		toolCalls += 1;
		const intent = compact(event.intent);
		const detail = intent ? `${event.toolName} | ${intent}` : event.toolName;
		if (ctx.hasUI) ctx.ui.setWorkingMessage(`[PROCESS] ${event.toolName}`);
		show(ctx, "PROCESS", `正在执行 ${detail}`, "warning");
	});

	pi.on("tool_execution_end", (event, ctx) => {
		if (ctx.hasUI) ctx.ui.setWorkingMessage("[PROCESS] 大模型继续处理");
		show(ctx, "PROCESS", `${event.toolName} 已完成，大模型继续处理`, "accent");
	});

	pi.on("agent_end", (event, ctx) => {
		if (event.willContinue) {
			show(ctx, "PROCESS", "正在自动继续，当前内容还不是最终总结", "warning");
			return;
		}

		if (ctx.hasUI) ctx.ui.setWorkingMessage();
		const last = event.messages.findLast(message => message.role === "assistant");
		const stopReason = last?.role === "assistant" ? last.stopReason : undefined;
		const stats = [elapsed(startedAt), `${toolCalls} 次工具调用`].filter(Boolean).join(" | ");
		if (stopReason === "error") {
			show(ctx, "ERROR", `本轮异常结束 | ${stats}`, "error");
			return;
		}
		if (stopReason === "aborted") {
			show(ctx, "STOP", `本轮已停止 | ${stats}`, "warning");
			return;
		}
		show(ctx, "DONE", `本轮完成 | ${stats} | [FINAL] 原始回复已高亮`, "success");
	});

	pi.on("session_shutdown", (_event, ctx) => {
		if (!ctx.hasUI) return;
		ctx.ui.setWorkingMessage();
		ctx.ui.setWidget(STATUS_WIDGET_KEY, undefined);
	});
}
