import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";

const STATUS_WIDGET_KEY = "output-clarity-status";

type StatusColor = "accent" | "success" | "warning" | "error" | "muted";

export function showStatus(
	ctx: ExtensionContext,
	label: string,
	message: string,
	color: StatusColor,
): void {
	if (!ctx.hasUI) return;
	ctx.ui.setWidget(
		STATUS_WIDGET_KEY,
		[`${ctx.ui.theme.fg(color, `[${label}]`)} ${message}`],
		{ placement: "aboveEditor" },
	);
}

export function clearStatus(ctx: ExtensionContext): void {
	if (!ctx.hasUI) return;
	ctx.ui.setWidget(STATUS_WIDGET_KEY, undefined);
}
