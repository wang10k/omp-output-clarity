import type { ExtensionAPI, ExtensionContext, Theme } from "@oh-my-pi/pi-coding-agent";

const CURSOR_MARKER = "\x1b_pi:c\x07";
const RESET_BACKGROUND = "\x1b[49m";
const VERTICAL_PADDING = 1;
type TopBorder = { content: string; width: number };


type EditorBase = InstanceType<ExtensionAPI["pi"]["CustomEditor"]>;

type EditorConstructor = new (...args: readonly unknown[]) => EditorBase;

export function fillBackground(line: string, width: number, theme: Theme): string {
	const background = theme.getBgAnsi("userMessageBg");
	const stabilized = line
		.replace(/\x1b\[(?:0)?m/g, match => `${match}${background}`)
		.replace(/\x1b\[49m/g, match => `${match}${background}`);
	const markerlessWidth = Bun.stringWidth(stabilized.replaceAll(CURSOR_MARKER, ""));
	const trailing = " ".repeat(Math.max(0, width - markerlessWidth));
	return `${background}${stabilized}${trailing}${RESET_BACKGROUND}`;
}

export function renderCodexEditor(
	lines: readonly string[],
	width: number,
	theme: Theme,
	verticalPadding = VERTICAL_PADDING,
): readonly string[] {
	const blank = fillBackground("", width, theme);
	return [
		...Array.from({ length: verticalPadding }, () => blank),
		...lines.map(line => fillBackground(line, width, theme)),
		...Array.from({ length: verticalPadding }, () => blank),
	];
}

export function createCodexEditorClass(Base: EditorConstructor, getTheme: () => Theme): EditorConstructor {
	return class CodexEditor extends Base {
		#requestedMaxHeight: number | undefined;
		#topBorderProvider: ((availableWidth: number) => TopBorder | undefined) | undefined;
		#verticalPadding = VERTICAL_PADDING;

		constructor(...args: readonly unknown[]) {
			super(...args);
			super.setBorderVisible(false);
			this.setPaddingX(0);
		}

		override setBorderVisible(_borderVisible: boolean): void {
			// The Codex panel is always borderless. Its status line is rendered separately below.
			super.setBorderVisible(false);
		}

		override setTopBorderProvider(
			provider: ((availableWidth: number) => TopBorder | undefined) | undefined,
		): void {
			this.#topBorderProvider = provider;
			super.setTopBorderProvider(undefined);
			if (this.#requestedMaxHeight !== undefined) {
				const statusHeight = provider ? 1 : 0;
				super.setMaxHeight(Math.max(1, this.#requestedMaxHeight - this.#verticalPadding * 2 - statusHeight));
			}
		}

		override setMaxHeight(maxHeight: number | undefined): void {
			this.#requestedMaxHeight = maxHeight;
			this.#verticalPadding = maxHeight === undefined || maxHeight >= 3 ? VERTICAL_PADDING : 0;
			const statusHeight = this.#topBorderProvider ? 1 : 0;
			const contentHeight = maxHeight === undefined
				? undefined
				: Math.max(1, maxHeight - this.#verticalPadding * 2 - statusHeight);
			super.setMaxHeight(contentHeight);
		}

		override render(width: number): readonly string[] {
			const theme = getTheme();
			this.setPromptGutter(theme.fg("accent", "› "));
			const editor = renderCodexEditor(super.render(width), width, theme, this.#verticalPadding);
			const topBorder = this.#topBorderProvider?.(width);
			if (!topBorder?.content) return editor;

			return [
				`${topBorder.content}${" ".repeat(Math.max(0, width - topBorder.width))}`,
				...editor,
			];
		}
	};
}

export function installCodexEditor(pi: ExtensionAPI): void {
	const Base = pi.pi.CustomEditor as EditorConstructor;
	const mount = (ctx: ExtensionContext): void => {
		if (!ctx.hasUI) return;
		ctx.ui.setEditorComponent((tui, editorTheme, keybindings) => {
			const CodexEditor = createCodexEditorClass(Base, () => ctx.ui.theme);
			return new CodexEditor(tui, editorTheme, keybindings);
		});
	};

	pi.on("session_start", (_event, ctx) => mount(ctx));
	pi.on("session_shutdown", (_event, ctx) => {
		if (ctx.hasUI) ctx.ui.setEditorComponent(undefined);
	});
}
