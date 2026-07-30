import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { installOutputLabels } from "./output-labels";
import { installStatusLifecycle } from "./status-lifecycle";
import { installToolDisplay } from "./tool-display";
import { installThemeCommand } from "./theme-install";

export default function outputClarity(pi: ExtensionAPI): void {
	pi.setLabel("Output Clarity");
	installOutputLabels(pi);
	installToolDisplay(pi);
	installStatusLifecycle(pi);
	installThemeCommand(pi);
}
