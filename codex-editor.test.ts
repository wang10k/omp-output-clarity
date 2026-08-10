import { stripVTControlCharacters } from "node:util";
import { expect, test } from "bun:test";
import type { Theme } from "@oh-my-pi/pi-coding-agent";
import {
	createCodexEditorClass,
	fillBackground,
	installCodexEditor,
	renderCodexEditor,
} from "./codex-editor";

const BACKGROUND = "\x1b[48;2;48;50;56m";
const CURSOR_MARKER = "\x1b_pi:c\x07";
const fakeTheme = {
	fg: (_color: string, text: string) => `\x1b[36m${text}\x1b[39m`,
	getBgAnsi: (color: string) => {
		if (color !== "userMessageBg") throw new Error(`unexpected background: ${color}`);
		return BACKGROUND;
	},
} as Theme;

class FakeEditor {
	borderVisible = true;
	paddingX = -1;
	promptGutter: string | undefined;
	maxHeight: number | undefined;
	topBorderProvider: ((availableWidth: number) => { content: string; width: number } | undefined) | undefined;

	setBorderVisible(value: boolean): void {
		this.borderVisible = value;
	}

	setPaddingX(value: number): void {
		this.paddingX = value;
	}

	setPromptGutter(value: string | undefined): void {
		this.promptGutter = value;
	}

	setMaxHeight(value: number | undefined): void {
		this.maxHeight = value;
	}

	setTopBorderProvider(
		provider: ((availableWidth: number) => { content: string; width: number } | undefined) | undefined,
	): void {
		this.topBorderProvider = provider;
	}

	render(_width: number): readonly string[] {
		return ["hello"];
	}
}

test("Codex editor renders a full-width panel with a prompt gutter and vertical breathing room", () => {
	const lines = renderCodexEditor([`\x1b[36m› \x1b[39m你${CURSOR_MARKER}`], 8, fakeTheme);

	expect(lines).toHaveLength(3);
	for (const line of lines) {
		expect(line.startsWith(BACKGROUND)).toBeTrue();
		expect(line.endsWith("\x1b[49m")).toBeTrue();
		const visible = stripVTControlCharacters(line.replaceAll(CURSOR_MARKER, ""));
		expect(Bun.stringWidth(visible)).toBe(8);
	}
	expect(lines[1]).toContain("› ");
	expect(lines[1]).toContain("你");
});

test("panel background survives nested ANSI resets", () => {
	const line = fillBackground("a\x1b[0mb\x1b[49mc", 5, fakeTheme);

	expect(line).toContain(`\x1b[0m${BACKGROUND}`);
	expect(line).toContain(`\x1b[49m${BACKGROUND}`);
	expect(Bun.stringWidth(stripVTControlCharacters(line))).toBe(5);
});

test("custom editor preserves the native editor while replacing only its chrome", () => {
	const CodexEditor = createCodexEditorClass(FakeEditor as never, () => fakeTheme);
	const editor = new CodexEditor() as unknown as FakeEditor;

	expect(editor.borderVisible).toBeFalse();
	expect(editor.paddingX).toBe(0);

	editor.setMaxHeight(6);
	expect(editor.maxHeight).toBe(4);
	expect(editor.render(8)).toHaveLength(3);
	expect(editor.promptGutter).toBe("\x1b[36m› \x1b[39m");

	editor.setMaxHeight(2);
	expect(editor.maxHeight).toBe(2);
	expect(editor.render(8)).toHaveLength(1);
});

test("Codex editor keeps the model status line above its borderless panel", () => {
	const CodexEditor = createCodexEditorClass(FakeEditor as never, () => fakeTheme);
	const editor = new CodexEditor() as unknown as FakeEditor;
	editor.setTopBorderProvider(width => {
		expect(width).toBe(20);
		return { content: "GPT-5.6 | high", width: 14 };
	});
	editor.setMaxHeight(6);

	const lines = editor.render(20);
	expect(editor.maxHeight).toBe(3);
	expect(lines).toHaveLength(4);
	expect(lines[0]).toBe("GPT-5.6 | high      ");
	expect(editor.borderVisible).toBeFalse();
});

test("editor mounts only in interactive sessions and restores the default on shutdown", () => {
	const handlers = new Map<string, (event: unknown, ctx: TestContext) => void>();
	const pi = {
		pi: { CustomEditor: FakeEditor },
		on: (event: string, handler: (event: unknown, ctx: TestContext) => void) => handlers.set(event, handler),
	};
	let editorFactory: ((...args: unknown[]) => FakeEditor) | undefined;
	const assignments: Array<typeof editorFactory> = [];
	const ctx: TestContext = {
		hasUI: true,
		ui: {
			theme: fakeTheme,
			setEditorComponent: factory => {
				editorFactory = factory;
				assignments.push(factory);
			},
		},
	};

	installCodexEditor(pi as never);
	handlers.get("session_start")?.({}, { ...ctx, hasUI: false });
	expect(assignments).toHaveLength(0);

	handlers.get("session_start")?.({}, ctx);
	expect(editorFactory).toBeFunction();
	const editor = editorFactory?.({}, {}, {});
	expect(editor).toBeInstanceOf(FakeEditor);
	expect(editor?.borderVisible).toBeFalse();

	handlers.get("session_shutdown")?.({}, ctx);
	expect(assignments.at(-1)).toBeUndefined();
});

type TestContext = {
	hasUI: boolean;
	ui: {
		theme: Theme;
		setEditorComponent(factory: ((...args: unknown[]) => FakeEditor) | undefined): void;
	};
};
