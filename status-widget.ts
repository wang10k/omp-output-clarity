import { Container, Spacer, Text, type ExtensionContext } from "@oh-my-pi/pi-coding-agent";

const STATUS_WIDGET_KEY = "output-clarity-status";

type StatusColor = "accent" | "success" | "warning" | "error" | "muted";

export function showStatus(
	ctx: ExtensionContext,
	label: string,
	message: string,
	color: StatusColor,
): void {
	if (!ctx.hasUI) return;
	const line = `${ctx.ui.theme.fg(color, `[${label}]`)} ${message}`;
	// RPC accepts only string arrays; the interactive TUI replaces this with the spaced component below.
	ctx.ui.setWidget(STATUS_WIDGET_KEY, [line], { placement: "aboveEditor" });
	ctx.ui.setWidget(
		STATUS_WIDGET_KEY,
		() => {
			const content = new Container();
			content.addChild(new Text(line, 1, 0));
			content.addChild(new Spacer(1));
			return content;
		},
		{ placement: "aboveEditor" },
	);
}

export function clearStatus(ctx: ExtensionContext): void {
	if (!ctx.hasUI) return;
	ctx.ui.setWidget(STATUS_WIDGET_KEY, undefined);
}
