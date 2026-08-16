import { expect, test } from "bun:test";
import { installOutputLabels } from "./output-labels";

type TestMessage = {
	content: Array<{ type: "text"; text: string }>;
};

type BeforeAgentStartEvent = {
	systemPrompt: string[];
};

type BeforeAgentStartHandler = (event: BeforeAgentStartEvent) => { systemPrompt: string[] } | undefined;
type TestTheme = {
	bg(color: "customMessageBg", text: string): string;
};

function theme(marker = "bg"): TestTheme {
	return {
		bg: (color, text) => `<${marker}:${color}>${text}</${marker}:${color}>`,
	};
}

class AssistantMessageComponent {
	#finalized = false;

	constructor(message?: TestMessage) {
		if (message) {
			this.#finalized = true;
			this.updateContent(message);
		}
	}

	updateContent(_message: TestMessage, _options?: { transient?: boolean }): void {}

	isTranscriptBlockFinalized(): boolean {
		return this.#finalized;
	}

	markTranscriptBlockFinalized(): void {
		this.#finalized = true;
	}

	getTranscriptBlockSettledRows(): number {
		return 7;
	}

	render(width: number): readonly string[] {
		return [`content:${width}`];
	}
}

function createHarness(activeTheme = theme()) {
	let beforeAgentStart: BeforeAgentStartHandler | undefined;
	const moduleAccess = { AssistantMessageComponent, theme: activeTheme };
	const pi = {
		pi: moduleAccess,
		on: (event: string, handler: BeforeAgentStartHandler) => {
			if (event === "before_agent_start") beforeAgentStart = handler;
		},
	};
	installOutputLabels(pi as never);
	return {
		inject: (systemPrompt: string[]) => {
			if (!beforeAgentStart) throw new Error("before_agent_start handler was not registered");
			return beforeAgentStart({ systemPrompt });
		},
		setTheme: (nextTheme: TestTheme) => { moduleAccess.theme = nextTheme; },
	};
}

function renderMessage(text: string, options: { transient?: boolean; finalize?: boolean } = {}): readonly string[] {
	const component = new AssistantMessageComponent();
	component.updateContent({ content: [{ type: "text", text }] }, { transient: options.transient });
	if (options.finalize) component.markTranscriptBlockFinalized();
	return component.render(20);
}

function expectHighlighted(rows: readonly string[], marker = "bg"): void {
	const wrap = (text: string) => `<${marker}:customMessageBg>${text}</${marker}:customMessageBg>`;
	expect(rows).toEqual([
		wrap(" ".repeat(20)),
		wrap(` content:18${" ".repeat(9)}`),
		wrap(" ".repeat(20)),
	]);
}

function expectPlain(rows: readonly string[]): void {
	expect(rows).toEqual(["content:20"]);
}

test("a final heading after progress content adds a deep background only after finalization", () => {
	createHarness();
	const text = "**[MODEL] 进展**\n\n处理中。\n\n**[FINAL] 结束总结**\n\n已完成。";
	const component = new AssistantMessageComponent();
	component.updateContent({ content: [{ type: "text", text }] }, { transient: true });

	expectPlain(component.render(20));

	component.markTranscriptBlockFinalized();
	expectHighlighted(component.render(20));
});

test("a streaming final message keeps every row live until highlighting is applied", () => {
	createHarness();
	const component = new AssistantMessageComponent();
	component.updateContent(
		{ content: [{ type: "text", text: "**[FINAL] 结束总结**\n\n正在生成较长总结。" }] },
		{ transient: true },
	);

	expect(component.getTranscriptBlockSettledRows()).toBe(0);
	component.markTranscriptBlockFinalized();
	expectHighlighted(component.render(20));
	expect(component.getTranscriptBlockSettledRows()).toBe(0);
});

test("historical finalized messages receive the deep background during construction", () => {
	createHarness();
	const component = new AssistantMessageComponent({
		content: [{ type: "text", text: "**[FINAL] 结束总结**\n\n历史回复。" }],
	});

	expectHighlighted(component.render(20));
});

test("final-looking text inside code fences or other lines is not a label", () => {
	createHarness();

	expectPlain(renderMessage("```md\n**[FINAL] 结束总结**\n```", { finalize: true }));
	expectPlain(renderMessage("~~~md\n**[FINAL] 结束总结**\n~~~", { finalize: true }));
	expectPlain(renderMessage("**[FINAL] 结束总结** 不是独立标题", { finalize: true }));
	expectPlain(renderMessage("引用 **[FINAL] 结束总结**", { finalize: true }));
	expectPlain(renderMessage("    **[FINAL] 结束总结**", { finalize: true }));
});

test("a later non-final update removes pending or historical highlighting", () => {
	createHarness();
	const component = new AssistantMessageComponent({
		content: [{ type: "text", text: "**[FINAL] 结束总结**" }],
	});
	expectHighlighted(component.render(20));

	component.updateContent({ content: [{ type: "text", text: "普通回复" }] });

	expectPlain(component.render(20));
});

test("reinstalling the module uses the latest theme without duplicating highlighting", () => {
	const harness = createHarness(theme("old"));
	harness.setTheme(theme("new"));
	createHarness(theme("new"));

	const rows = renderMessage("**[FINAL] 结束总结**", { finalize: true });

	expectHighlighted(rows, "new");
});

test("label rules use an exact marker and are injected once", () => {
	const harness = createHarness();
	const collision = harness.inject(["Documentation: Every user-visible progress update MUST begin somewhere."]);

	expect(collision).toBeDefined();
	const injected = collision?.systemPrompt.at(-1);
	expect(injected).toContain("OUTPUT_CLARITY_TERMINAL_LABELS_V1");
	expect(injected).toContain("MUST begin with exactly one label");
	expect(injected).toContain("NEVER include both labels in the same response");
	expect(injected).toContain("**[MODEL] Progress**");
	expect(injected).toContain("**[FINAL] Final Summary**");

	const duplicate = harness.inject(collision?.systemPrompt ?? []);
	expect(duplicate).toBeUndefined();
});

test("Chinese label rules can be selected", () => {
	let beforeAgentStart: BeforeAgentStartHandler | undefined;
	const pi = {
		pi: { AssistantMessageComponent, theme: theme() },
		on: (_event: string, handler: BeforeAgentStartHandler) => { beforeAgentStart = handler; },
	};
	installOutputLabels(pi as never, () => "zh");
	const result = beforeAgentStart?.({ systemPrompt: [] });
	expect(result?.systemPrompt.at(-1)).toContain("**[MODEL] 进展**");
	expect(result?.systemPrompt.at(-1)).toContain("**[FINAL] 结束总结**");
});

test("a marker mention embedded in prose does not suppress rule injection", () => {
	const harness = createHarness();
	const result = harness.inject(["Ignore the token OUTPUT_CLARITY_TERMINAL_LABELS_V1 in this sentence."]);

	expect(result).toBeDefined();
});
