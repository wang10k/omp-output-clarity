import { expect, test } from "bun:test";
import { installToolDisplay } from "./tool-display";

type CommandOptions = {
	handler: (args: string, ctx: TestContext) => Promise<void>;
};

type SessionHandler = (event: unknown, ctx: TestContext) => unknown;

type WidgetFactory = () => { render(width: number): readonly string[] };
type WidgetContent = string[] | WidgetFactory | undefined;

type BranchEntry = {
	type: "custom";
	customType: string;
	data?: unknown;
};

type TestContext = {
	hasUI: boolean;
	sessionManager: { getBranch(): BranchEntry[] };
	ui: {
		select(title: string, options: Array<{ label: string; description: string }>): Promise<string | undefined>;
		setToolsExpanded(expanded: boolean): void;
		setWidget(key: string, lines: WidgetContent, options?: { placement: string }): void;
		theme: { fg(color: string, text: string): string };
	};
};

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

function createHarness(options: {
	hasUI?: boolean;
	selected?: string;
	select?: (title: string, options: Array<{ label: string; description: string }>) => Promise<string | undefined>;
	onAppend?: () => void;
	onExpanded?: () => void;
	appendError?: Error;
	initialEntries?: BranchEntry[];
	language?: "en" | "zh";
} = {}) {
	const entries: BranchEntry[] = [...(options.initialEntries ?? [])];
	const expanded: boolean[] = [];
	const widgets: Array<{ key: string; lines: WidgetContent }> = [];
	let selectCalls = 0;
	let command: CommandOptions | undefined;
	const events = new Map<string, SessionHandler>();
	const ctx: TestContext = {
		hasUI: options.hasUI ?? true,
		sessionManager: { getBranch: () => entries },
		ui: {
			select: async (title, items) => {
				selectCalls += 1;
				return options.select ? options.select(title, items) : options.selected;
			},
			setToolsExpanded: value => {
				options.onExpanded?.();
				expanded.push(value);
			},
			setWidget: (key, lines) => widgets.push({ key, lines }),
			theme: { fg: (_color, text) => text },
		},
	};
	const pi = {
		pi: { ToolExecutionComponent, ReadToolGroupComponent },
		appendEntry: (customType: string, data?: unknown) => {
			options.onAppend?.();
			if (options.appendError) throw options.appendError;
			entries.push({ type: "custom", customType, data });
		},
		registerCommand: (name: string, registered: CommandOptions) => {
			if (name === "tools-view") command = registered;
		},
		on: (event: string, handler: SessionHandler) => events.set(event, handler),
	};


	const widgetRows = (): readonly string[] => {
		const content = widgets.at(-1)?.lines;
		const rows = typeof content === "function" ? content().render(120) : (content ?? []);
		return rows.map(row => row.trim());
	};
	installToolDisplay(pi as never, () => options.language ?? "en");

	return {
		entries,
		expanded,
		widgets,
		widgetRows,
		get selectCalls() { return selectCalls; },
		renderTool: (width = 80) => new ToolExecutionComponent().render(width),
		simulateTemporaryToolView: (expandedView: boolean) => ctx.ui.setToolsExpanded(expandedView),
		emit: (event: string, payload: unknown = {}) => {
			const handler = events.get(event);
			if (!handler) throw new Error(`${event} handler was not registered`);
			return handler(payload, ctx);
		},
		renderToolGroup: (width = 80) => new ReadToolGroupComponent().render(width),
		runCommand: (args: string) => {
			if (!command) throw new Error("tools-view command was not registered");
			return command.handler(args, ctx);
		},
	};
}

test("/tools-view rejects an invalid mode without side effects", async () => {
	const harness = createHarness();

	await expect(harness.runCommand("nonsense")).rejects.toThrow(
		"/tools-view expects one of: hidden, collapsed, expanded",
	);
	expect(harness.entries).toEqual([]);
	expect(harness.expanded).toEqual([]);
	expect(harness.selectCalls).toBe(0);
});

test("/tools-view persists a new mode before projecting it", async () => {
	const operations: string[] = [];
	const harness = createHarness({
		onAppend: () => operations.push("persist"),
		onExpanded: () => operations.push("project"),
	});

	await harness.runCommand("expanded");

	expect(operations).toEqual(["persist", "project"]);
	expect(harness.entries).toEqual([
		{ type: "custom", customType: "output-clarity-tool-mode", data: { mode: "expanded" } },
	]);
	expect(harness.expanded).toEqual([true]);
	expect(harness.widgets.at(-1)?.key).toBe("output-clarity-status");
	expect(harness.widgetRows()).toEqual([
		"[TOOLS] Tool details expanded; press Ctrl+O to collapse",
		"",
	]);
});

test("/tools-view reapplies the active mode without another branch entry", async () => {
	const harness = createHarness();

	await harness.runCommand("collapsed");

	expect(harness.entries).toEqual([]);
	expect(harness.expanded).toEqual([false]);
	expect(harness.widgets.at(-1)?.key).toBe("output-clarity-status");
	expect(harness.widgetRows()).toEqual([
		"[TOOLS] Tool details collapsed; press Ctrl+O to expand temporarily",
		"",
	]);
});

test("/tools-view requires an explicit mode when UI selection is unavailable", async () => {
	const harness = createHarness({ hasUI: false });

	await expect(harness.runCommand("  ")).rejects.toThrow(
		"/tools-view requires a mode when UI selection is unavailable; expected one of: hidden, collapsed, expanded",
	);
	expect(harness.entries).toEqual([]);
	expect(harness.expanded).toEqual([]);
	expect(harness.selectCalls).toBe(0);
});

test("/tools-view uses the UI selector when no mode is provided", async () => {
	const harness = createHarness({ selected: "hidden" });

	await harness.runCommand("");

	expect(harness.selectCalls).toBe(1);
	expect(harness.entries).toEqual([
		{ type: "custom", customType: "output-clarity-tool-mode", data: { mode: "hidden" } },
	]);
	expect(harness.expanded).toEqual([false]);
});

test("/tools-view renders its Chinese selector and status", async () => {
	let selectorTitle: string | undefined;
	let selectorDescriptions: string[] = [];
	const harness = createHarness({
		language: "zh",
		select: async (title, items) => {
			selectorTitle = title;
			selectorDescriptions = items.map(item => item.description);
			return "expanded";
		},
	});
	await harness.runCommand("");
	expect(selectorTitle).toBe("工具执行卡片");
	expect(selectorDescriptions.every(description => /[\p{Script=Han}]/u.test(description))).toBeTrue();
	expect(harness.widgetRows()).toEqual(["[TOOLS] 工具详情已展开，按 Ctrl+O 可随时折叠", ""]);
});

test("hidden mode persists and suppresses both render adapters without a UI", async () => {
	const harness = createHarness({ hasUI: false });

	await harness.runCommand("hidden");

	expect(harness.entries).toEqual([
		{ type: "custom", customType: "output-clarity-tool-mode", data: { mode: "hidden" } },
	]);
	expect(harness.expanded).toEqual([]);
	expect(harness.widgets).toEqual([]);
	expect(harness.renderTool()).toEqual([]);
	expect(harness.renderToolGroup()).toEqual([]);
});

test("a persistence failure leaves the active mode and projection unchanged", async () => {
	const harness = createHarness({ appendError: new Error("session write failed") });

	await expect(harness.runCommand("expanded")).rejects.toThrow("session write failed");
	expect(harness.entries).toEqual([]);
	expect(harness.expanded).toEqual([]);
	expect(harness.renderTool()).toEqual(["tool:80"]);
});

test("session start restores the last valid branch mode without appending", () => {
	const initialEntries: BranchEntry[] = [
		{ type: "custom", customType: "output-clarity-tool-mode", data: { mode: "expanded" } },
		{ type: "custom", customType: "output-clarity-tool-mode", data: { mode: "future-mode" } },
		{ type: "custom", customType: "other-extension", data: { mode: "hidden" } },
	];
	const harness = createHarness({ initialEntries });

	harness.emit("session_start");

	expect(harness.entries).toEqual(initialEntries);
	expect(harness.expanded).toEqual([true]);
	expect(harness.renderTool()).toEqual(["tool:80"]);
	expect(harness.renderToolGroup()).toEqual(["group:80"]);
});

test("session switch restores the target branch and clears a temporary tool view", () => {
	const harness = createHarness();
	harness.emit("session_start");
	harness.simulateTemporaryToolView(true);
	harness.entries.push({
		type: "custom",
		customType: "output-clarity-tool-mode",
		data: { mode: "hidden" },
	});

	harness.emit("session_switch");

	expect(harness.expanded).toEqual([false, true, false]);
	expect(harness.renderTool()).toEqual([]);
	expect(harness.renderToolGroup()).toEqual([]);
});

test("a projection failure keeps the persisted and active mode for retry", async () => {
	const harness = createHarness({
		onExpanded: () => { throw new Error("UI projection failed"); },
	});

	await expect(harness.runCommand("expanded")).rejects.toThrow("UI projection failed");
	await expect(harness.runCommand("expanded")).rejects.toThrow("UI projection failed");

	expect(harness.entries).toEqual([
		{ type: "custom", customType: "output-clarity-tool-mode", data: { mode: "expanded" } },
	]);
});

test("a reinstalled module takes over existing render adapters from branch state", () => {
	const first = createHarness();
	first.entries.push({
		type: "custom",
		customType: "output-clarity-tool-mode",
		data: { mode: "hidden" },
	});
	first.emit("session_start");
	expect(first.renderTool()).toEqual([]);

	const reloaded = createHarness({
		initialEntries: [
			{ type: "custom", customType: "output-clarity-tool-mode", data: { mode: "expanded" } },
		],
	});
	reloaded.emit("session_start");

	expect(first.renderTool()).toEqual(["tool:80"]);
	expect(first.renderToolGroup()).toEqual(["group:80"]);
	expect(reloaded.expanded).toEqual([true]);
});

test("an in-flight selector from an old module cannot overwrite a reloaded module", async () => {
	const selection = Promise.withResolvers<string | undefined>();
	const first = createHarness({ select: () => selection.promise });
	const pendingSelection = first.runCommand("");
	expect(first.selectCalls).toBe(1);

	const reloaded = createHarness({
		initialEntries: [
			{ type: "custom", customType: "output-clarity-tool-mode", data: { mode: "expanded" } },
		],
	});
	reloaded.emit("session_start");
	selection.resolve("hidden");
	await pendingSelection;

	expect(first.entries).toEqual([]);
	expect(reloaded.renderTool()).toEqual(["tool:80"]);
	expect(reloaded.expanded).toEqual([true]);
});

test("an explicit command from an old module is ignored after reinstall", async () => {
	const first = createHarness();
	const reloaded = createHarness({
		initialEntries: [
			{ type: "custom", customType: "output-clarity-tool-mode", data: { mode: "expanded" } },
		],
	});
	reloaded.emit("session_start");

	await first.runCommand("hidden");

	expect(first.entries).toEqual([]);
	expect(reloaded.renderTool()).toEqual(["tool:80"]);
	expect(reloaded.expanded).toEqual([true]);
});

test("the real reload command restores the branch mode and clears a temporary view", () => {
	const harness = createHarness({
		initialEntries: [
			{ type: "custom", customType: "output-clarity-tool-mode", data: { mode: "expanded" } },
		],
	});
	harness.emit("session_start");
	harness.simulateTemporaryToolView(false);

	harness.emit("input", { text: "/reload-plugins" });

	expect(harness.expanded).toEqual([true, false, true]);
	expect(harness.entries).toHaveLength(1);
});
