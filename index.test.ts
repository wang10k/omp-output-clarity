import { expect, test } from "bun:test";
import outputClarity from "./index";

type TestMessage = {
	content: Array<{ type: "text"; text: string }>;
};

type EventHandler = (event: unknown, ctx: unknown) => unknown;

type Command = {
	handler(args: string, ctx: unknown): Promise<void>;
};

class AssistantMessageComponent {
	#finalized = false;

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

class ToolExecutionComponent {
	render(width: number): readonly string[] {
		return [`tool:${width}`];
	}
}

class ReadToolGroupComponent {
	render(width: number): readonly string[] {
		return [`group:${width}`];
	}
}
class StatusLineComponent {
	updateSettings(_settings: unknown): void {}

	getTopBorder(_width: number): { content: string; width: number } {
		return { content: "", width: 0 };
	}

	dispose(): void {}
}

test("the entrypoint installs every output-clarity capability", () => {
	const labels: string[] = [];
	const commands = new Map<string, Command>();
	const events = new Map<string, EventHandler[]>();
	const pi = {
		pi: {
			AssistantMessageComponent,
			ToolExecutionComponent,
			ReadToolGroupComponent,
			StatusLineComponent,
			getAgentDir: () => "/unused",
			theme: {
				boxRound: {
					topLeft: "+",
					topRight: "+",
					bottomLeft: "+",
					bottomRight: "+",
					horizontal: "-",
					vertical: "|",
				},
				fg: (_color: string, text: string) => text,
				bg: (color: string, text: string) => `<${color}>${text}</${color}>`,
			},
		},
		setLabel: (label: string) => labels.push(label),
		registerCommand: (name: string, command: Command) => commands.set(name, command),
		appendEntry: () => {},
		on: (event: string, handler: EventHandler) => {
			const handlers = events.get(event) ?? [];
			handlers.push(handler);
			events.set(event, handlers);
		},
	};

	outputClarity(pi as never);

	expect(labels).toEqual(["Output Clarity"]);
	expect([...commands.keys()].sort()).toEqual(["output-clarity-language", "output-clarity-theme", "status-line", "tools-view"]);
	expect(events.get("before_agent_start")).toHaveLength(1);
	expect(events.get("session_start")).toHaveLength(4);
	expect(events.get("session_switch")).toHaveLength(3);
	expect(events.get("session_branch")).toHaveLength(2);
	expect(events.get("session_tree")).toHaveLength(2);
	expect(events.get("session_shutdown")).toHaveLength(2);
	for (const event of [
		"input",
		"agent_start",
		"message_start",
		"message_end",
		"tool_execution_start",
		"tool_execution_end",
		"auto_retry_start",
		"auto_retry_end",
		"auto_compaction_start",
		"auto_compaction_end",
		"agent_end",
	]) {
		expect(events.get(event)).toHaveLength(1);
	}

	const component = new AssistantMessageComponent();
	component.updateContent({ content: [{ type: "text", text: "**[FINAL] 结束总结**" }] });
	component.markTranscriptBlockFinalized();
	const rendered = component.render(20);
	expect(rendered).toEqual([
		`<customMessageBg>${" ".repeat(20)}</customMessageBg>`,
		`<customMessageBg> content:18${" ".repeat(9)}</customMessageBg>`,
		`<customMessageBg>${" ".repeat(20)}</customMessageBg>`,
	]);
});
