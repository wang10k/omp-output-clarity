import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { showStatus } from "./status-widget";
import type { Language } from "./language";

const TOOL_DISPLAY_MODES = ["hidden", "collapsed", "expanded"] as const;
type ToolDisplayMode = (typeof TOOL_DISPLAY_MODES)[number];
const TOOL_MODE_ENTRY = "output-clarity-tool-mode";
const TOOL_VISIBILITY_PATCH = Symbol.for("output-clarity.tool-visibility.patch");
const TOOL_VISIBILITY_STATE = Symbol.for("output-clarity.tool-visibility.state");

type ToolVisibilityState = { hidden: boolean; owner: symbol };
type RenderablePrototype = {
	render(width: number): readonly string[];
} & Record<symbol, unknown>;

const MODE_MESSAGE: Record<ToolDisplayMode, readonly [string, string]> = {
	hidden: ["Tool cards hidden; use /tools-view collapsed or expanded to restore them", "工具卡片已隐藏；使用 /tools-view collapsed 或 expanded 恢复"],
	collapsed: ["Tool details collapsed; press Ctrl+O to expand temporarily", "工具详情已折叠，按 Ctrl+O 可临时展开"],
	expanded: ["Tool details expanded; press Ctrl+O to collapse", "工具详情已展开，按 Ctrl+O 可随时折叠"],
};

function installRenderAdapters(pi: ExtensionAPI): ToolVisibilityState {
	const globals = globalThis as unknown as Record<symbol, unknown>;
	const state = (globals[TOOL_VISIBILITY_STATE] as ToolVisibilityState | undefined) ?? {
		hidden: false,
		owner: Symbol("output-clarity.tool-display.owner"),
	};
	globals[TOOL_VISIBILITY_STATE] = state;

	for (const Component of [pi.pi.ToolExecutionComponent, pi.pi.ReadToolGroupComponent]) {
		const prototype = Component.prototype as unknown as RenderablePrototype;
		if (prototype[TOOL_VISIBILITY_PATCH] === true) continue;
		prototype[TOOL_VISIBILITY_PATCH] = true;
		const originalRender = prototype.render;
		prototype.render = function renderToolCard(width: number): readonly string[] {
			return state.hidden ? [] : originalRender.call(this, width);
		};
	}
	return state;
}

function projectToolDisplay(
	ctx: ExtensionContext,
	visibility: ToolVisibilityState,
	mode: ToolDisplayMode,
	language: Language,
): void {
	visibility.hidden = mode === "hidden";
	if (!ctx.hasUI) return;
	ctx.ui.setToolsExpanded(mode === "expanded");
	showStatus(ctx, "TOOLS", MODE_MESSAGE[mode][language === "zh" ? 1 : 0], "success");
}

function isToolDisplayMode(value: string): value is ToolDisplayMode {
	return TOOL_DISPLAY_MODES.some(mode => mode === value);
}

function restoreMode(ctx: ExtensionContext): ToolDisplayMode {
	const branch = ctx.sessionManager.getBranch();
	for (let index = branch.length - 1; index >= 0; index -= 1) {
		const entry = branch[index];
		if (entry?.type !== "custom" || entry.customType !== TOOL_MODE_ENTRY) continue;
		const data = entry.data;
		if (!data || typeof data !== "object" || !("mode" in data)) continue;
		if (typeof data.mode === "string" && isToolDisplayMode(data.mode)) return data.mode;
	}
	return "collapsed";
}

export function installToolDisplay(pi: ExtensionAPI, getLanguage: () => Language = () => "en"): void {
	let activeMode: ToolDisplayMode = "collapsed";
	const visibility = installRenderAdapters(pi);
	const owner = Symbol("output-clarity.tool-display.owner");
	visibility.owner = owner;
	visibility.hidden = false;
	pi.registerCommand("tools-view", {
		description: "Hide, collapse, or expand tool cards / 隐藏、折叠或展开工具卡片",
		getArgumentCompletions: prefix => TOOL_DISPLAY_MODES
			.filter(mode => mode.startsWith(prefix))
			.map(mode => ({ value: mode, label: mode })),
		handler: async (args, ctx) => {
			if (visibility.owner !== owner) return;
			const argument = args.trim();
			let requested: ToolDisplayMode;
			if (argument) {
				if (!isToolDisplayMode(argument)) {
					throw new Error("/tools-view expects one of: hidden, collapsed, expanded");
				}
				requested = argument;
			} else {
				if (!ctx.hasUI) {
					throw new Error(
						"/tools-view requires a mode when UI selection is unavailable; expected one of: hidden, collapsed, expanded",
					);
				}
				const zh = getLanguage() === "zh";
				const selected = await ctx.ui.select(zh ? "工具执行卡片" : "Tool execution cards", [
					{ label: "hidden", description: zh ? "隐藏 - 不显示工具参数和输出卡片，工具仍正常执行。" : "Hide tool parameters and output cards without affecting execution." },
					{ label: "collapsed", description: zh ? "折叠 - 只显示摘要，需要时按 Ctrl+O 临时展开。" : "Show summaries; press Ctrl+O to expand temporarily." },
					{ label: "expanded", description: zh ? "展开 - 显示完整工具参数和输出。" : "Show complete tool parameters and output." },
				]);
				if (visibility.owner !== owner) return;
				if (!selected) return;
				if (!isToolDisplayMode(selected)) {
					throw new Error("/tools-view selector returned an unsupported mode");
				}
				requested = selected;
			}

			if (requested !== activeMode) {
				pi.appendEntry(TOOL_MODE_ENTRY, { mode: requested });
				activeMode = requested;
			}
			projectToolDisplay(ctx, visibility, activeMode, getLanguage());
		},
	});
	const restoreActiveMode = (_event: unknown, ctx: ExtensionContext): void => {
		if (visibility.owner !== owner) return;
		activeMode = restoreMode(ctx);
		projectToolDisplay(ctx, visibility, activeMode, getLanguage());
	};
	pi.on("session_start", restoreActiveMode);
	pi.on("session_switch", restoreActiveMode);
	pi.on("input", (event, ctx) => {
		if (event.text.trim() !== "/reload-plugins") return;
		restoreActiveMode(event, ctx);
	});
}
