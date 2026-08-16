import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";

export const LANGUAGES = ["en", "zh"] as const;
export type Language = (typeof LANGUAGES)[number];
export const LANGUAGE_ENTRY = "output-clarity-language";

const LANGUAGE_LABEL: Record<Language, string> = { en: "English", zh: "中文" };

export type Translator = (english: string, chinese: string) => string;

export function translate(language: Language): Translator {
	return (english, chinese) => language === "zh" ? chinese : english;
}

export function restoreLanguage(ctx: ExtensionContext): Language {
	const entries = ctx.sessionManager.getBranch().filter(entry =>
		entry.type === "custom" && entry.customType === LANGUAGE_ENTRY,
	);
	const latest = entries.at(-1);
	const language = latest && "data" in latest && typeof latest.data === "object" && latest.data
		&& "language" in latest.data && latest.data.language;
	return typeof language === "string" && LANGUAGES.includes(language as Language) ? language as Language : "en";
}

export function installLanguage(pi: ExtensionAPI): () => Language {
	let active: Language = "en";
	const restore = (_event: unknown, ctx: ExtensionContext): void => {
		active = restoreLanguage(ctx);
	};
	pi.registerCommand("output-clarity-language", {
		description: "Switch plugin language / 切换插件语言",
		getArgumentCompletions: prefix => LANGUAGES
			.filter(language => language.startsWith(prefix))
			.map(language => ({ value: language, label: LANGUAGE_LABEL[language] })),
		handler: async (args, ctx) => {
			const requested = args.trim() as Language;
			if (args.trim() && !LANGUAGES.includes(requested)) {
				throw new Error("/output-clarity-language expects one of: en, zh");
			}
			if (!requested) {
				if (!ctx.hasUI) throw new Error("/output-clarity-language requires en or zh without an interactive UI");
				const selected = await ctx.ui.select("Plugin language / 插件语言", LANGUAGES.map(language => ({
					label: LANGUAGE_LABEL[language],
					description: language === "en" ? "Use English interface text." : "使用中文界面文案。",
				})));
				if (!selected) return;
				const index = LANGUAGES.findIndex(language => LANGUAGE_LABEL[language] === selected);
				if (index < 0) throw new Error("/output-clarity-language selector returned an unsupported language");
				active = LANGUAGES[index]!;
			} else {
				active = requested;
			}
			pi.appendEntry(LANGUAGE_ENTRY, { language: active });
			if (ctx.hasUI) ctx.ui.notify(active === "zh" ? "已切换为中文" : "Switched to English", "info");
		},
	});
	pi.on("session_start", restore);
	pi.on("session_switch", restore);
	pi.on("session_branch", restore);
	pi.on("session_tree", restore);
	return () => active;
}