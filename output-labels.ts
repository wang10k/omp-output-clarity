import type { AssistantMessageComponent, ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import type { Language } from "./language";

const FINAL_HEADING_LINE = /^ {0,3}\*\*\[FINAL\] (?:Final Summary|结束总结)\*\*[ \t\r]*$/;
// Keep the legacy symbol key so upgrades never stack adapters over the old highlighter.
const FINAL_HIGHLIGHT_PATCH = Symbol.for("output-clarity.final-highlight");
const OUTPUT_LABEL_RULES_MARKER = "OUTPUT_CLARITY_TERMINAL_LABELS_V1";

function outputLabelRules(language: Language): string {
	const progress = language === "zh" ? "进展" : "Progress";
	const final = language === "zh" ? "结束总结" : "Final Summary";
	return `${OUTPUT_LABEL_RULES_MARKER}
# Terminal Output Labels

- Every user-visible response MUST begin with exactly one label on its own line.
- Use \`**[MODEL] ${progress}**\` for progress updates while work remains.
- Use \`**[FINAL] ${final}**\` only for the final response after all work and verification are complete.
- NEVER include both labels in the same response.
- Keep the final response concise and separate results, verification, and unresolved risks when those sections apply.
- The terminal highlights the original completed final response with a themed background and spacing; do not repeat the same summary elsewhere.`;
}

const CODE_FENCE_LINE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

type AssistantMessage = Parameters<AssistantMessageComponent["updateContent"]>[0];
type HighlightTheme = ExtensionAPI["pi"]["theme"];
type FinalHighlightState = {
	finalMessages: WeakSet<object>;
	latestMessages: WeakMap<object, AssistantMessage>;
	getTheme: () => HighlightTheme;
};
type FinalHighlightPatch = {
	version: 5;
	state: FinalHighlightState;
};
type HighlightablePrototype = AssistantMessageComponent & {
	[FINAL_HIGHLIGHT_PATCH]?: true | FinalHighlightPatch | { version: number };
};

function containsFinalHeading(text: string): boolean {
	let fence: string | undefined;
	for (const line of text.split("\n")) {
		const fenceMatch = CODE_FENCE_LINE.exec(line);
		if (fence !== undefined) {
			if (
				fenceMatch &&
				fenceMatch[1]![0] === fence[0] &&
				fenceMatch[1]!.length >= fence.length &&
				fenceMatch[2]!.trim() === ""
			) {
				fence = undefined;
			}
			continue;
		}
		if (fenceMatch) {
			const marker = fenceMatch[1]!;
			const info = fenceMatch[2]!;
			if (!(marker[0] === "`" && info.includes("`"))) fence = marker;
			continue;
		}
		if (FINAL_HEADING_LINE.test(line)) return true;
	}
	return false;
}

function isFinalMessage(message: AssistantMessage | undefined): boolean {
	if (!message) return false;
	return message.content.some(content => content.type === "text" && containsFinalHeading(content.text));
}

function installFinalHighlight(pi: ExtensionAPI): void {
	const { AssistantMessageComponent } = pi.pi;
	const prototype = AssistantMessageComponent.prototype as HighlightablePrototype;
	const installed = prototype[FINAL_HIGHLIGHT_PATCH];
	if (installed && installed !== true && installed.version === 5 && "state" in installed) {
		installed.state.getTheme = () => pi.pi.theme;
		return;
	}
	// Older adapters cannot be safely unwrapped in place. OMP restarts install this version cleanly.
	if (installed) return;

	const state: FinalHighlightState = {
		finalMessages: new WeakSet(),
		latestMessages: new WeakMap(),
		getTheme: () => pi.pi.theme,
	};
	prototype[FINAL_HIGHLIGHT_PATCH] = { version: 5, state };
	const originalUpdateContent = prototype.updateContent;
	const originalMarkFinalized = prototype.markTranscriptBlockFinalized;
	const originalSettledRows = prototype.getTranscriptBlockSettledRows;
	const originalRender = prototype.render;

	prototype.updateContent = function updateHighlightedContent(message, options): void {
		originalUpdateContent.call(this, message, options);
		state.latestMessages.set(this, message);
		if (this.isTranscriptBlockFinalized() && isFinalMessage(message)) state.finalMessages.add(this);
		else state.finalMessages.delete(this);
	};
	prototype.markTranscriptBlockFinalized = function markHighlightedFinal(): void {
		originalMarkFinalized.call(this);
		if (isFinalMessage(state.latestMessages.get(this))) state.finalMessages.add(this);
		else state.finalMessages.delete(this);
	};
	prototype.getTranscriptBlockSettledRows = function getHighlightedSettledRows(): number {
		// Once the leading final label arrives, every row must remain repaintable because
		// finalization changes the whole block's width and background styling.
		if (isFinalMessage(state.latestMessages.get(this))) return 0;
		return originalSettledRows.call(this);
	};
	prototype.render = function renderHighlightedFinal(width: number): readonly string[] {
		if (!state.finalMessages.has(this) || width < 3) return originalRender.call(this, width);
		const innerWidth = width - 2;
		const lines = originalRender.call(this, innerWidth);
		if (lines.length === 0) return lines;
		const theme = state.getTheme();
		const highlighted = lines.map(line => {
			const clipped = Bun.wrapAnsi(line, innerWidth, { hard: true, wordWrap: false }).split("\n", 1)[0] ?? "";
			const inset = ` ${clipped}${" ".repeat(Math.max(0, innerWidth - Bun.stringWidth(clipped, { countAnsiEscapeCodes: false })))} `;
			return theme.bg("customMessageBg", inset);
		});
		const blank = theme.bg("customMessageBg", " ".repeat(width));
		return [blank, ...highlighted, blank];
	};
}

function hasRulesMarker(block: string): boolean {
	for (const line of block.split("\n")) {
		if (line.trim() === OUTPUT_LABEL_RULES_MARKER) return true;
	}
	return false;
}

export function installOutputLabels(pi: ExtensionAPI, getLanguage: () => Language = () => "en"): void {
	installFinalHighlight(pi);
	pi.on("before_agent_start", event => {
		if (event.systemPrompt.some(hasRulesMarker)) return;
		return { systemPrompt: [...event.systemPrompt, outputLabelRules(getLanguage())] };
	});
}
