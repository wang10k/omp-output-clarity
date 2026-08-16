import {
	ALL_SEGMENT_IDS,
	type ExtensionAPI,
	type ExtensionUISelectItem,
	type Settings,
	type StatusLinePreset,
	type StatusLineSegmentId,
	type StatusLineSettings,
} from "@oh-my-pi/pi-coding-agent";
import type { Language } from "./language";
import { matchesKey } from "@oh-my-pi/pi-tui";

const COMMAND_NAME = "status-line";
const DONE = "Save and close";
const DONE_ZH = "保存并关闭";
const STATUS_LINE_REFRESH_PATCH = Symbol.for("output-clarity.status-line-refresh");

const DEFAULT_LEFT_PLACEMENT: readonly StatusLineSegmentId[] = [
	"pi",
	"hostname",
	"model",
	"mode",
	"collab",
	"path",
	"git",
	"pr",
	"session",
	"subagents",
];
const DEFAULT_RIGHT_PLACEMENT: readonly StatusLineSegmentId[] = [
	"session_name",
	"usage",
	"cache_hit",
	"token_in",
	"token_out",
	"token_total",
	"token_rate",
	"cache_read",
	"cache_write",
	"cost",
	"context_pct",
	"context_total",
	"time_spent",
	"time",
];

const SEGMENT_COPY: Record<StatusLineSegmentId, { label: string; description: string }> = {
	pi: { label: "OMP identity", description: "OMP identity or focused subagent." },
	model: { label: "Model", description: "Current model and thinking level." },
	mode: { label: "Mode", description: "Plan, goal, loop, Vibe, and other modes." },
	path: { label: "Working directory", description: "Current project path." },
	git: { label: "Git", description: "Branch and workspace change counts." },
	pr: { label: "Pull Request", description: "Pull Request associated with the current branch." },
	subagents: { label: "Subagents", description: "Number of active subagents." },
	token_in: { label: "Input tokens", description: "Input token count for this session." },
	token_out: { label: "Output tokens", description: "Output token count for this session." },
	token_total: { label: "Total tokens", description: "Total token count for this session." },
	token_rate: { label: "Generation speed", description: "Tokens generated per second." },
	cost: { label: "Cost", description: "Estimated cost for this session." },
	context_pct: { label: "Context percent", description: "Context window usage percentage." },
	context_total: { label: "Context usage", description: "Used and total context tokens." },
	time_spent: { label: "Elapsed time", description: "Actual model runtime." },
	time: { label: "Current time", description: "Local clock." },
	session: { label: "Session ID", description: "Current session identifier." },
	hostname: { label: "Hostname", description: "Current device hostname." },
	cache_read: { label: "Cache read", description: "Input tokens read from cache." },
	cache_write: { label: "Cache write", description: "Tokens written to cache." },
	cache_hit: { label: "Cache hit rate", description: "Input token cache hit rate." },
	session_name: { label: "Session name", description: "Current session name." },
	usage: { label: "Usage", description: "Subscription usage and reset time." },
	collab: { label: "Collaboration", description: "Collaboration role and participant count." },
};
const SEGMENT_COPY_ZH: Record<StatusLineSegmentId, { label: string; description: string }> = {
	pi: { label: "OMP 标识", description: "OMP 标识或当前聚焦的子代理。" },
	model: { label: "模型", description: "当前模型及思考等级。" },
	mode: { label: "运行模式", description: "计划、目标、循环、Vibe 等运行状态。" },
	path: { label: "工作目录", description: "当前项目路径。" },
	git: { label: "Git", description: "分支和工作区改动数量。" },
	pr: { label: "Pull Request", description: "当前分支关联的 Pull Request。" },
	subagents: { label: "子代理", description: "活跃子代理数量。" },
	token_in: { label: "输入 Token", description: "本会话输入 Token 数量。" },
	token_out: { label: "输出 Token", description: "本会话输出 Token 数量。" },
	token_total: { label: "总 Token", description: "本会话 Token 总量。" },
	token_rate: { label: "生成速度", description: "当前每秒生成 Token 数量。" },
	cost: { label: "费用", description: "本会话估算费用。" },
	context_pct: { label: "上下文占比", description: "上下文窗口使用百分比。" },
	context_total: { label: "上下文用量", description: "上下文已用和总 Token 数量。" },
	time_spent: { label: "耗时", description: "模型实际运行时间。" },
	time: { label: "当前时间", description: "本地时钟。" },
	session: { label: "会话 ID", description: "当前会话标识。" },
	hostname: { label: "主机名", description: "当前设备主机名。" },
	cache_read: { label: "缓存读取", description: "缓存命中的输入 Token 数量。" },
	cache_write: { label: "缓存写入", description: "写入缓存的 Token 数量。" },
	cache_hit: { label: "缓存命中率", description: "输入 Token 的缓存命中率。" },
	session_name: { label: "会话名称", description: "当前会话名称。" },
	usage: { label: "额度用量", description: "订阅额度及重置时间。" },
	collab: { label: "协作", description: "协作会话角色和参与者数量。" },
};

export type StatusLineSnapshot = {
	left: StatusLineSegmentId[];
	right: StatusLineSegmentId[];
};

type SettingsStore = Pick<Settings, "get" | "set" | "flush">;
type StatusLineInstance = {
	updateSettings(next: StatusLineSettings): void;
	getTopBorder(width: number): { content: string; width: number };
	dispose(): void;
};
type RefreshState = {
	version: 1;
	instances: Set<StatusLineInstance>;
};
type StatusLinePrototype = StatusLineInstance & {
	[STATUS_LINE_REFRESH_PATCH]?: RefreshState;
};

type PresetResolver = (preset: StatusLinePreset) => {
	leftSegments: StatusLineSegmentId[];
	rightSegments: StatusLineSegmentId[];
};

function activeSegments(store: SettingsStore, presetFor: PresetResolver): StatusLineSnapshot {
	const preset = store.get("statusLine.preset");
	if (preset === "custom") {
		return {
			left: [...store.get("statusLine.leftSegments")],
			right: [...store.get("statusLine.rightSegments")],
		};
	}
	const definition = presetFor(preset);
	return { left: [...definition.leftSegments], right: [...definition.rightSegments] };
}

export function statusLinePlacement(active: StatusLineSnapshot): StatusLineSnapshot {
	const left = [...active.left];
	const right = [...active.right];
	const placed = new Set<StatusLineSegmentId>([...left, ...right]);
	for (const id of DEFAULT_LEFT_PLACEMENT) {
		if (placed.has(id)) continue;
		left.push(id);
		placed.add(id);
	}
	for (const id of DEFAULT_RIGHT_PLACEMENT) {
		if (placed.has(id)) continue;
		right.push(id);
		placed.add(id);
	}
	for (const id of ALL_SEGMENT_IDS) {
		if (!placed.has(id)) right.push(id);
	}
	return { left, right };
}

export function statusLineOptions(enabled: ReadonlySet<StatusLineSegmentId>, language: Language = "en"): ExtensionUISelectItem[] {
	return ALL_SEGMENT_IDS.map(id => ({
		label: language === "zh" ? SEGMENT_COPY_ZH[id].label : SEGMENT_COPY[id].label,
		description: `${enabled.has(id) ? (language === "zh" ? "显示" : "Shown") : (language === "zh" ? "隐藏" : "Hidden")} - ${language === "zh" ? SEGMENT_COPY_ZH[id].description : SEGMENT_COPY[id].description} ID: ${id}`,
	}));
}

export function selectedStatusLineSegments(
	placement: StatusLineSnapshot,
	enabled: ReadonlySet<StatusLineSegmentId>,
): StatusLineSnapshot {
	return {
		left: placement.left.filter(id => enabled.has(id)),
		right: placement.right.filter(id => enabled.has(id)),
	};
}

function sameSelection(left: ReadonlySet<StatusLineSegmentId>, right: ReadonlySet<StatusLineSegmentId>): boolean {
	return left.size === right.size && [...left].every(id => right.has(id));
}

async function selectSegments(
	enabled: Set<StatusLineSegmentId>,
	ctx: Parameters<Parameters<ExtensionAPI["registerCommand"]>[1]["handler"]>[1],
	language: Language,
): Promise<boolean> {
	let cursorIndex = 0;
	const unsubscribe = ctx.ui.onTerminalInput(data => {
		if (matchesKey(data, "space")) return { data: "\r" };
	});
	const zh = language === "zh";
	const copy = zh ? SEGMENT_COPY_ZH : SEGMENT_COPY;
	const done = zh ? DONE_ZH : DONE;
	try {
		while (true) {
			const options = [
				...statusLineOptions(enabled, language),
				{ label: done, description: zh ? "保存到 OMP 原生状态栏配置。" : "Save to OMP's native status-line configuration." },
			];
			const checkedIndices = ALL_SEGMENT_IDS.map((id, index) => enabled.has(id) ? index : -1).filter(index => index >= 0);
			const title = zh ? `状态栏显示项 (${enabled.size}/${ALL_SEGMENT_IDS.length})` : `Status-line segments (${enabled.size}/${ALL_SEGMENT_IDS.length})`;
			const choice = await ctx.ui.select(title, options, {
				initialIndex: cursorIndex,
				selectionMarker: "checkbox",
				checkedIndices,
				markableCount: ALL_SEGMENT_IDS.length,
				helpText: zh ? "up/down 导航  enter/space 切换  选择保存并关闭  Esc 取消" : "up/down navigate  enter/space toggle  select Save and close  Esc cancel",
			});
			if (!choice) return false;
			if (choice === done) return true;
			const index = ALL_SEGMENT_IDS.findIndex(segment => copy[segment].label === choice);
			if (index < 0) throw new Error("/status-line selector returned an unsupported segment");
			cursorIndex = index;
			const id = ALL_SEGMENT_IDS[index]!;
			if (enabled.has(id)) enabled.delete(id);
			else enabled.add(id);
		}
	} finally {
		unsubscribe();
	}
}

function persistSelection(
	store: SettingsStore,
	placement: StatusLineSnapshot,
	enabled: ReadonlySet<StatusLineSegmentId>,
): void {
	const selected = selectedStatusLineSegments(placement, enabled);
	store.set("statusLine.preset", "custom");
	store.set("statusLine.leftSegments", selected.left);
	store.set("statusLine.rightSegments", selected.right);
}

function currentNativeSettings(store: SettingsStore): StatusLineSettings {
	return {
		preset: store.get("statusLine.preset"),
		leftSegments: store.get("statusLine.leftSegments"),
		rightSegments: store.get("statusLine.rightSegments"),
		separator: store.get("statusLine.separator"),
		showHookStatus: store.get("statusLine.showHookStatus"),
		sessionAccent: store.get("statusLine.sessionAccent"),
		transparent: store.get("statusLine.transparent"),
		segmentOptions: store.get("statusLine.segmentOptions"),
		compactThinkingLevel: store.get("statusLine.compactThinkingLevel"),
	};
}

function installRefreshAdapter(pi: ExtensionAPI): RefreshState {
	const prototype = pi.pi.StatusLineComponent.prototype as unknown as StatusLinePrototype;
	const installed = prototype[STATUS_LINE_REFRESH_PATCH];
	if (installed?.version === 1) return installed;

	const state: RefreshState = { version: 1, instances: new Set() };
	prototype[STATUS_LINE_REFRESH_PATCH] = state;
	const originalUpdateSettings = prototype.updateSettings;
	const originalGetTopBorder = prototype.getTopBorder;
	const originalDispose = prototype.dispose;
	prototype.updateSettings = function updateTrackedSettings(next): void {
		state.instances.add(this);
		originalUpdateSettings.call(this, next);
	};
	prototype.getTopBorder = function getTrackedTopBorder(width): { content: string; width: number } {
		state.instances.add(this);
		return originalGetTopBorder.call(this, width);
	};
	prototype.dispose = function disposeTrackedStatusLine(): void {
		state.instances.delete(this);
		originalDispose.call(this);
	};
	return state;
}

export function installStatusLineConfig(
	pi: ExtensionAPI,
	store: SettingsStore = pi.pi.settings,
	getLanguage: () => Language = () => "en",
): void {
	const refresh = installRefreshAdapter(pi);
	pi.registerCommand(COMMAND_NAME, {
		description: "Configure visible status-line segments / 配置状态栏显示项",
		handler: async (_args, ctx) => {
			if (!ctx.hasUI) throw new Error("/status-line requires an interactive UI");

			const active = activeSegments(store, pi.pi.getPreset);
			const placement = statusLinePlacement(active);
			const original = new Set<StatusLineSegmentId>([...active.left, ...active.right]);
			const enabled = new Set(original);
			if (!(await selectSegments(enabled, ctx, getLanguage())) || sameSelection(enabled, original)) return;

			persistSelection(store, placement, enabled);
			await store.flush();
			const next = currentNativeSettings(store);
			for (const instance of refresh.instances) instance.updateSettings(next);
			ctx.ui.notify(getLanguage() === "zh" ? "状态栏显示项已保存" : "Status-line segments saved", "info");
		},
	});
}
