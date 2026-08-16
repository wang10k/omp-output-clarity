import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { installCodexEditor } from "./codex-editor";
import { installOutputLabels } from "./output-labels";
import { installLanguage } from "./language";
import { installStatusLifecycle } from "./status-lifecycle";
import { installStatusLineConfig } from "./status-line-config";
import { installToolDisplay } from "./tool-display";
import { installThemeCommand } from "./theme-install";

export default function outputClarity(pi: ExtensionAPI): void {
	pi.setLabel("Output Clarity");
	const getLanguage = installLanguage(pi);
	installCodexEditor(pi);
	installOutputLabels(pi, getLanguage);
	installToolDisplay(pi, getLanguage);
	installStatusLineConfig(pi, undefined, getLanguage);
	installStatusLifecycle(pi, undefined, getLanguage);
	installThemeCommand(pi);
}