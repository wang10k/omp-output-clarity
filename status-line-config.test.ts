import { expect, test } from "bun:test";
import { ALL_SEGMENT_IDS, type StatusLineSegmentId } from "@oh-my-pi/pi-coding-agent";
import {
	installStatusLineConfig,
	selectedStatusLineSegments,
	statusLineOptions,
	statusLinePlacement,
	type StatusLineSnapshot,
} from "./status-line-config";

const SNAPSHOT: StatusLineSnapshot = {
	left: ["model", "path", "git"],
	right: ["session_name", "cost", "context_pct"],
};

class StatusLineComponent {
	settings: unknown[] = [];
	updateSettings(next: unknown): void {
		this.settings.push(next);
	}
	getTopBorder(_width: number): { content: string; width: number } {
		return { content: "status", width: 6 };
	}
	dispose(): void {}
}

function createStore() {
	const values: Record<string, unknown> = {
		"statusLine.preset": "custom",
		"statusLine.leftSegments": [...SNAPSHOT.left],
		"statusLine.rightSegments": [...SNAPSHOT.right],
		"statusLine.separator": "powerline-thin",
		"statusLine.showHookStatus": true,
		"statusLine.sessionAccent": true,
		"statusLine.transparent": false,
		"statusLine.segmentOptions": {},
		"statusLine.compactThinkingLevel": false,
	};
	let flushes = 0;
	return {
		values,
		get flushes() { return flushes; },
		get: (path: string) => values[path],
		set: (path: string, value: unknown) => { values[path] = value; },
		flush: async () => { flushes += 1; },
	};
}

function createHarness(store = createStore(), language: "en" | "zh" = "en") {
	let command: { description?: string; handler(args: string, ctx: TestContext): Promise<void> } | undefined;
	const pi = {
		pi: { StatusLineComponent },
		registerCommand: (name: string, options: typeof command) => {
			if (name === "status-line") command = options;
		},
	};
	installStatusLineConfig(pi as never, store as never, () => language);
	return {
		store,
		run: async (ctx: TestContext) => {
			if (!command) throw new Error("status-line command was not registered");
			await command.handler("", ctx);
		},
		description: () => command?.description,
	};
}

type TestContext = {
	hasUI: boolean;
	ui: {
		select: (title: string, options: Array<{ label: string; description?: string }>, config: unknown) => Promise<string | undefined>;
		onTerminalInput: (
			handler: (data: string) => { consume?: boolean; data?: string } | undefined,
		) => () => void;
		notify: (message: string, type: string) => void;
	};
};

test("the selector exposes every native OMP status-line segment", () => {
	const enabled = new Set<StatusLineSegmentId>(["model", "git", "cost"]);
	const options = statusLineOptions(enabled) as Array<{ label: string; description?: string }>;

	expect(options).toHaveLength(ALL_SEGMENT_IDS.length);
	expect(options.find(option => option.label === "Model")?.description).toStartWith("Shown -");
	expect(options.find(option => option.label === "Working directory")?.description).toStartWith("Hidden -");
});

test("the selector exposes Chinese translations", () => {
	const enabled = new Set<StatusLineSegmentId>(["model"]);
	const options = statusLineOptions(enabled, "zh") as Array<{ label: string; description?: string }>;
	expect(options.find(option => option.label === "模型")?.description).toStartWith("显示 -");
	expect(options.find(option => option.label === "工作目录")?.description).toStartWith("隐藏 -");
});

test("newly enabled segments receive stable native left and right placement", () => {
	const placement = statusLinePlacement(SNAPSHOT);
	const enabled = new Set<StatusLineSegmentId>(["model", "git", "hostname", "token_rate", "time"]);

	expect(selectedStatusLineSegments(placement, enabled)).toEqual({
		left: ["model", "git", "hostname"],
		right: ["token_rate", "time"],
	});
	expect(new Set([...placement.left, ...placement.right])).toEqual(new Set(ALL_SEGMENT_IDS));
});

test("/status-line persists native custom settings and refreshes the live component", async () => {
	const harness = createHarness();
	const statusLine = new StatusLineComponent();
	statusLine.getTopBorder(120);
	const choices = ["Model", "Generation speed", "Save and close"];
	const notifications: string[] = [];
	const configurations: Array<Record<string, unknown>> = [];
	await harness.run({
		hasUI: true,
		ui: {
			select: async (_title, _options, config) => {
				configurations.push(config as Record<string, unknown>);
				return choices.shift();
			},
			onTerminalInput: () => () => {},
			notify: message => notifications.push(message),
		},
	});

	expect(harness.store.values["statusLine.preset"]).toBe("custom");
	expect(harness.store.values["statusLine.leftSegments"]).toEqual(["path", "git"]);
	expect(harness.store.values["statusLine.rightSegments"]).toEqual([
		"session_name",
		"cost",
		"context_pct",
		"token_rate",
	]);
	expect(harness.store.flushes).toBe(1);
	expect(statusLine.settings).toHaveLength(1);
	expect(notifications).toEqual(["Status-line segments saved"]);
	expect(configurations[0]).toMatchObject({
		selectionMarker: "checkbox",
		markableCount: ALL_SEGMENT_IDS.length,
	});
	expect(configurations.map(config => config.initialIndex)).toEqual([
		0,
		ALL_SEGMENT_IDS.indexOf("model"),
		ALL_SEGMENT_IDS.indexOf("token_rate"),
	]);
	expect(configurations.at(-1)?.signal).toBeUndefined();
});

test("/status-line completes the Chinese selection and save flow", async () => {
	const harness = createHarness(createStore(), "zh");
	const choices = ["模型", "保存并关闭"];
	const titles: string[] = [];
	const notifications: string[] = [];
	await harness.run({
		hasUI: true,
		ui: {
			select: async (title, _options, _config) => {
				titles.push(title);
				return choices.shift();
			},
			onTerminalInput: () => () => {},
			notify: message => notifications.push(message),
		},
	});
	expect(harness.store.values["statusLine.leftSegments"]).toEqual(["path", "git"]);
	expect(notifications).toEqual(["状态栏显示项已保存"]);
	expect(titles[0]).toStartWith("状态栏显示项");
	expect(harness.description()).toContain("配置状态栏显示项");
});

test("Space toggles the current row without resetting the cursor", async () => {
	const harness = createHarness();
	let inputHandler: ((data: string) => { consume?: boolean; data?: string } | undefined) | undefined;
	let call = 0;
	await harness.run({
		hasUI: true,
		ui: {
			select: async (_title, _options, config) => {
				const dialog = config as { initialIndex?: number };
				if (call++ === 0) {
					expect(inputHandler?.(" ")).toEqual({ data: "\r" });
					return "Model";
				}
				expect(dialog.initialIndex).toBe(ALL_SEGMENT_IDS.indexOf("model"));
				return "Save and close";
			},
			onTerminalInput: handler => {
				inputHandler = handler;
				return () => {
					if (inputHandler === handler) inputHandler = undefined;
				};
			},
			notify: () => {},
		},
	});

	expect(harness.store.values["statusLine.leftSegments"]).toEqual(["path", "git"]);
	expect(harness.store.flushes).toBe(1);
});

test("cancelling /status-line leaves settings untouched", async () => {
	const harness = createHarness();
	await harness.run({
		hasUI: true,
		ui: {
			select: async () => undefined,
			onTerminalInput: () => () => {},
			notify: () => {},
		},
	});

	expect(harness.store.values["statusLine.leftSegments"]).toEqual(SNAPSHOT.left);
	expect(harness.store.values["statusLine.rightSegments"]).toEqual(SNAPSHOT.right);
	expect(harness.store.flushes).toBe(0);
});
