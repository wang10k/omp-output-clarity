import { expect, test } from "bun:test";
import { installLanguage, LANGUAGE_ENTRY, restoreLanguage } from "./language";

type BranchEntry = { type: string; customType?: string; data?: unknown };

test("English is the default and the latest branch preference wins", () => {
	const context: { sessionManager: { getBranch: () => BranchEntry[] } } = { sessionManager: { getBranch: () => [] } };
	expect(restoreLanguage(context as never)).toBe("en");

	context.sessionManager.getBranch = () => [
		{ type: "custom", customType: LANGUAGE_ENTRY, data: { language: "zh" } },
		{ type: "custom", customType: LANGUAGE_ENTRY, data: { language: "en" } },
	] as BranchEntry[];
	expect(restoreLanguage(context as never)).toBe("en");
});

test("the language command persists Chinese and restores it on session start", async () => {
	let command: { handler(args: string, ctx: unknown): Promise<void> } | undefined;
	let sessionStart: ((event: unknown, ctx: unknown) => void) | undefined;
	const entries: BranchEntry[] = [];
	const notifications: string[] = [];
	const pi = {
		registerCommand: (name: string, value: typeof command) => {
			if (name === "output-clarity-language") command = value;
		},
		appendEntry: (customType: string, data: unknown) => entries.push({ type: "custom", customType, data }),
		on: (event: string, handler: typeof sessionStart) => {
			if (event === "session_start") sessionStart = handler;
		},
	};
	const getLanguage = installLanguage(pi as never);
	const context = {
		hasUI: true,
		ui: { notify: (message: string) => notifications.push(message) },
		sessionManager: { getBranch: () => entries },
	};

	if (!command) throw new Error("language command not registered");
	await command.handler("zh", context);
	expect(entries).toEqual([{ type: "custom", customType: LANGUAGE_ENTRY, data: { language: "zh" } }]);
	expect(notifications).toEqual(["已切换为中文"]);
	expect(getLanguage()).toBe("zh");

	if (!sessionStart) throw new Error("session_start handler not registered");
	sessionStart({}, context);
	expect(getLanguage()).toBe("zh");
});

test("the language selector presents bilingual discovery copy", async () => {
	let command: { description?: string; handler(args: string, ctx: unknown): Promise<void> } | undefined;
	let title: string | undefined;
	const pi = {
		registerCommand: (name: string, value: typeof command) => {
			if (name === "output-clarity-language") command = value;
		},
		appendEntry: () => {},
		on: () => {},
	};
	installLanguage(pi as never);
	if (!command) throw new Error("language command not registered");
	await command.handler("", {
		hasUI: true,
		ui: {
			select: async (selectorTitle: string) => {
				title = selectorTitle;
				return undefined;
			},
		},
	});
	expect(command.description).toContain("切换插件语言");
	expect(title).toBe("Plugin language / 插件语言");
});
