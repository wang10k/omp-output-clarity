import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { installCodexEditor } from "./codex-editor";
import { installOutputLabels } from "./output-labels";
import { installStatusLifecycle } from "./status-lifecycle";
import { installStatusLineConfig } from "./status-line-config";
import { installToolDisplay } from "./tool-display";
import { installThemeCommand } from "./theme-install";

export default function outputClarity(pi: ExtensionAPI): void {
	pi.setLabel("Output Clarity");
	installCodexEditor(pi);
	installOutputLabels(pi);
	installToolDisplay(pi);
	installStatusLineConfig(pi);
	installStatusLifecycle(pi);
	installThemeCommand(pi);
}