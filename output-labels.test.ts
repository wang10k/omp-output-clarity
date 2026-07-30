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
	boxRound: {
		topLeft: string;
		topRight: string;
		bottomLeft: string;
		bottomRight: string;
		horizontal: string;
		vertical: string;
	};
	fg(color: string, text: string): string;
	bg(color: string, text: string): string;
};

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

	render(width: number): readonly string[] {
		return [`content:${width}`];
	}
}

function theme(corner: string): TestTheme {
	return {
		boxRound: {
			topLeft: corner,
			topRight: corner,
			bottomLeft: corner,
			bottomRight: corner,
			horizontal: "-",
			vertical: "|",
		},
		fg: (_color, text) => text,
		bg: (_color, text) => text,
	};
}

function createHarness(activeTheme = theme("+")) {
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

function expectHighlighted(rows: readonly string[], corner = "+"): void {
	expect(rows[0]).toBe(`${corner}${"-".repeat(18)}${corner}`);
	expect(rows.at(-1)).toBe(`${corner}${"-".repeat(18)}${corner}`);
}

function expectPlain(rows: readonly string[]): void {
	expect(rows).toEqual(["content:20"]);
}

test("a final heading after progress content highlights only after finalization", () => {
	createHarness();
	const text = "**[MODEL] 进展**\n\n处理中。\n\n**[FINAL] 结束总结**\n\n已完成。";
	const component = new AssistantMessageComponent();
	component.updateContent({ content: [{ type: "text", text }] }, { transient: true });

	expectPlain(component.render(20));

	component.markTranscriptBlockFinalized();
	expectHighlighted(component.render(20));
});

test("historical finalized messages are highlighted during construction", () => {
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

test("a later non-final update removes a pending or historical highlight", () => {
	createHarness();
	const component = new AssistantMessageComponent({
		content: [{ type: "text", text: "**[FINAL] 结束总结**" }],
	});
	expectHighlighted(component.render(20));

	component.updateContent({ content: [{ type: "text", text: "普通回复" }] });

	expectPlain(component.render(20));
});

test("reinstalling the module transfers rendering to the latest theme", () => {
	createHarness(theme("A"));
	createHarness(theme("B"));

	const rows = renderMessage("**[FINAL] 结束总结**", { finalize: true });

	expectHighlighted(rows, "B");
});

test("runtime theme changes affect existing highlight adapters", () => {
	const harness = createHarness(theme("A"));
	harness.setTheme(theme("B"));

	const rows = renderMessage("**[FINAL] 结束总结**", { finalize: true });

	expectHighlighted(rows, "B");
});

test("label rules use an exact marker and are injected once", () => {
	const harness = createHarness();
	const collision = harness.inject(["Documentation: Every user-visible progress update MUST begin somewhere."]);

	expect(collision).toBeDefined();
	const injected = collision?.systemPrompt.at(-1);
	expect(injected).toContain("OUTPUT_CLARITY_TERMINAL_LABELS_V1");
	expect(injected).toContain("MUST begin with exactly one label");
	expect(injected).toContain("NEVER include both labels in the same response");

	const duplicate = harness.inject(collision?.systemPrompt ?? []);
	expect(duplicate).toBeUndefined();
});

test("a marker mention embedded in prose does not suppress rule injection", () => {
	const harness = createHarness();
	const result = harness.inject(["Ignore the token OUTPUT_CLARITY_TERMINAL_LABELS_V1 in this sentence."]);

	expect(result).toBeDefined();
});
