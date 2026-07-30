import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { AssistantMessageComponent, ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { installToolDisplay } from "./tool-display";
import { clearStatus, showStatus } from "./status-widget";

const FINAL_HEADING = /^\s*\*\*\[FINAL\] 结束总结\*\*/mu;
const FINAL_HIGHLIGHT_PATCH = Symbol.for("output-clarity.final-highlight");
const OUTPUT_LABEL_MARKER = "Every user-visible progress update MUST begin";
const OUTPUT_LABEL_RULES = `# Terminal Output Labels

- Every user-visible progress update MUST begin with \`**[MODEL] 进展**\` on its own line.
- Every final response MUST begin with \`**[FINAL] 结束总结**\` on its own line.
- Keep the final response concise and separate results, verification, and unresolved risks when those sections apply.
- The terminal highlights the original completed final response in place; do not repeat the same summary elsewhere.
- NEVER use \`[FINAL]\` for progress, tool activity, or an unfinished answer.`;
const THEME_URL = new URL("./themes/output-clarity.json", import.meta.url);

type HighlightablePrototype = AssistantMessageComponent & {
	[FINAL_HIGHLIGHT_PATCH]?: boolean;
};
type AssistantMessage = Parameters<AssistantMessageComponent["updateContent"]>[0];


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


function showReady(ctx: ExtensionContext): void {
	showStatus(
		ctx,
		"READY",
		"[MODEL] 大模型输出 | [PROCESS] 执行过程 | [FINAL] 结束总结",
		"muted",
	);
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

	pi.setLabel("Output Clarity");
	installFinalHighlight(pi);
	installToolDisplay(pi);

	pi.on("before_agent_start", event => {
		if (event.systemPrompt.some(block => block.includes(OUTPUT_LABEL_MARKER))) return;
		return { systemPrompt: [...event.systemPrompt, OUTPUT_LABEL_RULES] };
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
		showReady(ctx);
	});

	pi.on("session_switch", (_event, ctx) => {
		startedAt = 0;
		toolCalls = 0;
		showReady(ctx);
	});

	pi.on("agent_start", (_event, ctx) => {
		startedAt = Date.now();
		toolCalls = 0;
		if (ctx.hasUI) ctx.ui.setWorkingMessage("[PROCESS] 大模型正在处理");
		showStatus(ctx, "PROCESS", "大模型正在处理，工具调用会显示为独立卡片", "accent");
	});

	pi.on("message_start", (event, ctx) => {
		if (event.message.role !== "assistant") return;
		showStatus(ctx, "MODEL", "以下流式文字来自大模型，等待 [DONE] 后再视为结束", "accent");
	});

	pi.on("tool_execution_start", (event, ctx) => {
		toolCalls += 1;
		const intent = compact(event.intent);
		const detail = intent ? `${event.toolName} | ${intent}` : event.toolName;
		if (ctx.hasUI) ctx.ui.setWorkingMessage(`[PROCESS] ${event.toolName}`);
		showStatus(ctx, "PROCESS", `正在执行 ${detail}`, "warning");
	});

	pi.on("tool_execution_end", (event, ctx) => {
		if (ctx.hasUI) ctx.ui.setWorkingMessage("[PROCESS] 大模型继续处理");
		showStatus(ctx, "PROCESS", `${event.toolName} 已完成，大模型继续处理`, "accent");
	});

	pi.on("agent_end", (event, ctx) => {
		if (event.willContinue) {
			showStatus(ctx, "PROCESS", "正在自动继续，当前内容还不是最终总结", "warning");
			return;
		}

		if (ctx.hasUI) ctx.ui.setWorkingMessage();
		const last = event.messages.findLast(message => message.role === "assistant");
		const stopReason = last?.role === "assistant" ? last.stopReason : undefined;
		const stats = [elapsed(startedAt), `${toolCalls} 次工具调用`].filter(Boolean).join(" | ");
		if (stopReason === "error") {
			showStatus(ctx, "ERROR", `本轮异常结束 | ${stats}`, "error");
			return;
		}
		if (stopReason === "aborted") {
			showStatus(ctx, "STOP", `本轮已停止 | ${stats}`, "warning");
			return;
		}
		showStatus(ctx, "DONE", `本轮完成 | ${stats} | [FINAL] 原始回复已高亮`, "success");
	});

	pi.on("session_shutdown", (_event, ctx) => {
		if (!ctx.hasUI) return;
		ctx.ui.setWorkingMessage();
		clearStatus(ctx);
	});
}
