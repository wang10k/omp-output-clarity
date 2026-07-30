import { expect, test } from "bun:test";
import outputClarity from "./index";

type TestMessage = {
	content: Array<{ type: "text"; text: string }>;
};

class AssistantMessageComponent {
	updateContent(_message: TestMessage, _options?: { transient?: boolean }): void {}

	markTranscriptBlockFinalized(): void {}

	render(width: number): readonly string[] {
		return [`content:${width}`];
	}
}

class ToolComponent {
	render(width: number): readonly string[] {
		return [`tool:${width}`];
	}
}

function installPlugin(): void {
	const theme = {
		boxRound: {
			topLeft: "╭",
			topRight: "╮",
			bottomLeft: "╰",
			bottomRight: "╯",
			horizontal: "─",
			vertical: "│",
		},
		fg: (_color: string, text: string) => text,
		bg: (_color: string, text: string) => text,
	};
	const pi = {
		pi: {
			AssistantMessageComponent,
			ToolExecutionComponent: ToolComponent,
			ReadToolGroupComponent: ToolComponent,
			theme,
		},
		setLabel: () => {},
		registerCommand: () => {},
		appendEntry: () => {},
		on: () => {},
	};
	outputClarity(pi as never);
}

test("a completed response with progress before the final heading is highlighted", () => {
	installPlugin();
	const component = new AssistantMessageComponent();
	component.updateContent({
		content: [{
			type: "text",
			text: "**[MODEL] 进展**\n\n处理中。\n\n**[FINAL] 结束总结**\n\n已完成。",
		}],
	});
	component.markTranscriptBlockFinalized();

	const rendered = component.render(20);

	expect(rendered[0]).toBe(`╭${"─".repeat(18)}╮`);
	expect(rendered.at(-1)).toBe(`╰${"─".repeat(18)}╯`);
});
