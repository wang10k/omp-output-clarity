import { expect, test } from "bun:test";
import { installStatusLifecycle } from "./status-lifecycle";

type Handler = (event: Record<string, unknown>, ctx: TestContext) => unknown;

type WidgetFactory = () => { render(width: number): readonly string[] };
type WidgetContent = string[] | WidgetFactory | undefined;

type TestContext = {
	hasUI: boolean;
	ui: {
		setWorkingMessage(message?: string): void;
		setWidget(key: string, lines: WidgetContent, options?: { placement: string }): void;
		theme: { fg(color: string, text: string): string };
	};
};

type WidgetUpdate = {
	key: string;
	lines: WidgetContent;
	options?: { placement: string };
};

function assistant(stopReason: "stop" | "length" | "toolUse" | "error" | "aborted" = "stop") {
	return { role: "assistant", stopReason };
}


function renderWidget(content: WidgetContent, width = 120): readonly string[] {
	const rows = typeof content === "function" ? content().render(width) : (content ?? []);
	return rows.map(row => row.trimEnd());
}
function createHarness(
	initialTime = 0,
	options: { acceptsWidgetFactories?: boolean; language?: "en" | "zh" } = {},
) {
	let time = initialTime;
	const handlers = new Map<string, Handler>();
	const widgets: WidgetUpdate[] = [];
	const workingMessages: Array<string | undefined> = [];
	const ctx: TestContext = {
		hasUI: true,
		ui: {
			setWorkingMessage: message => workingMessages.push(message),
			setWidget: (key, lines, widgetOptions) => {
				if (typeof lines === "function" && options.acceptsWidgetFactories === false) return;
				widgets.push({ key, lines, options: widgetOptions });
			},
			theme: { fg: (color, text) => `<${color}>${text}</${color}>` },
		},
	};
	const pi = {
		on: (event: string, handler: Handler) => handlers.set(event, handler),
	};
	installStatusLifecycle(pi as never, () => time, () => options.language ?? "zh");

	return {
		widgets,
		workingMessages,
		advance: (milliseconds: number) => { time += milliseconds; },
		emit: (event: string, payload: Record<string, unknown> = {}) => {
			const handler = handlers.get(event);
			if (!handler) throw new Error(`${event} handler was not registered`);
			return handler({ type: event, ...payload }, ctx);
		},
		statusRows: () => renderWidget(widgets.at(-1)?.lines),
		status: () => renderWidget(widgets.at(-1)?.lines)[0],
		working: () => workingMessages.at(-1),
	};
}

test("status widgets leave breathing room above the editor status line", () => {
	const harness = createHarness();
	harness.emit("session_start");

	expect(harness.statusRows()).toHaveLength(2);
	expect(harness.statusRows().at(-1)).toBe("");
});

test("status widgets retain an RPC string fallback when factories are unsupported", () => {
	const harness = createHarness(0, { acceptsWidgetFactories: false });
	harness.emit("session_start");

	expect(harness.status()).toBe(
		"<muted>[READY]</muted> [MODEL] 大模型输出 | [PROCESS] 执行过程 | [FINAL] 结束总结",
	);
});

test("status widgets default to English", () => {
	const harness = createHarness(0, { language: "en" });
	harness.emit("session_start");
	expect(harness.status()).toBe(
		" <muted>[READY]</muted> [MODEL] Model output | [PROCESS] Process | [FINAL] Final Summary",
	);
});

test("English covers retry, compaction, continuation, and terminal states", () => {
	const retry = createHarness(0, { language: "en" });
	retry.emit("agent_start");
	retry.emit("auto_retry_start", { attempt: 2, maxAttempts: 4, delayMs: 1500 });
	expect(retry.status()).toContain("Model request failed; retry 2/4 in 1.5s");
	expect(retry.working()).toBe("[PROCESS] Waiting to retry");
	retry.emit("agent_end", { messages: [], willContinue: true });
	expect(retry.status()).toContain("Continuing automatically; current content is not the final summary");
	retry.emit("auto_retry_end", { success: true, attempt: 2 });
	expect(retry.status()).toContain("Retry recovered; model continuing");

	const compaction = createHarness(0, { language: "en" });
	compaction.emit("auto_compaction_start", { action: "context-full", reason: "overflow" });
	expect(compaction.status()).toContain("Compacting context | context-full");
	compaction.emit("auto_compaction_end", { aborted: false, willRetry: true, skipped: false });
	expect(compaction.status()).toContain("Context compacted; continuing automatically");

	const completed = createHarness(0, { language: "en" });
	completed.emit("agent_start");
	completed.emit("message_end", { message: assistant() });
	completed.emit("agent_end", { messages: [assistant()] });
	expect(completed.status()).toContain("Turn complete | 0.0s | 0 tool calls | [FINAL] Original response highlighted");

	const stopped = createHarness(0, { language: "en" });
	stopped.emit("agent_start");
	stopped.emit("message_end", { message: assistant("length") });
	stopped.emit("agent_end", { messages: [assistant("length")] });
	expect(stopped.status()).toContain("Turn stopped at the output length limit");

	const failed = createHarness(0, { language: "en" });
	failed.emit("agent_start");
	failed.emit("message_end", { message: assistant("error") });
	failed.emit("agent_end", { messages: [assistant("error")] });
	expect(failed.status()).toContain("Turn ended with an error");
});

test("parallel tools remain in PROCESS until every active tool settles", () => {
	const harness = createHarness();
	harness.emit("agent_start");
	harness.emit("tool_execution_start", { toolCallId: "read", toolName: "read", intent: "读取配置" });
	harness.emit("tool_execution_start", { toolCallId: "test", toolName: "bash", intent: "运行测试" });

	expect(harness.status()).toContain("[PROCESS]</warning> 正在执行 2 个工具 | read, bash");
	expect(harness.working()).toBe("[PROCESS] 2 个工具执行中");

	harness.emit("tool_execution_end", { toolCallId: "read", toolName: "read", isError: false });

	expect(harness.status()).toContain("read 已完成 | 仍有 1 个工具执行中");
	expect(harness.status()).not.toContain("大模型继续处理");
	expect(harness.working()).toBe("[PROCESS] 1 个工具执行中");

	harness.emit("tool_execution_end", { toolCallId: "test", toolName: "bash", isError: false });

	expect(harness.status()).toContain("bash 已完成，大模型继续处理");
	expect(harness.working()).toBe("[PROCESS] 大模型正在处理工具结果");
});

test("tool failures stay non-terminal and remain visible in completion stats", () => {
	const harness = createHarness();
	harness.emit("agent_start");
	harness.emit("tool_execution_start", { toolCallId: "test", toolName: "bash" });
	harness.emit("tool_execution_end", { toolCallId: "test", toolName: "bash", isError: true });

	expect(harness.status()).toContain("<error>[PROCESS]</error> bash 执行失败，大模型正在处理错误");
	expect(harness.working()).toBe("[PROCESS] 大模型正在处理工具结果");

	harness.advance(1500);
	harness.emit("message_end", { message: assistant() });
	harness.emit("agent_end", { messages: [assistant()] });

	expect(harness.status()).toContain(
		"<success>[DONE]</success> 本轮完成 | 1.5s | 1 次工具调用，1 次失败 | [FINAL] 原始回复已深色高亮",
	);
	expect(harness.working()).toBeUndefined();
});

test("automatic continuation never exposes a terminal state", () => {
	const harness = createHarness();
	harness.emit("agent_start");
	harness.emit("auto_retry_start", { attempt: 2, maxAttempts: 4, delayMs: 1500 });

	expect(harness.status()).toContain("1.5s 后进行第 2/4 次重试");
	expect(harness.working()).toBe("[PROCESS] 等待自动重试");

	harness.emit("message_end", { message: assistant("error") });
	harness.emit("agent_end", { messages: [assistant("error")], willContinue: true });

	expect(harness.status()).toContain("<warning>[PROCESS]</warning> 正在自动继续");
	expect(harness.status()).not.toContain("[ERROR]");
	expect(harness.working()).toBe("[PROCESS] 正在自动继续");

	harness.emit("auto_retry_end", { success: true, attempt: 2 });
	expect(harness.status()).toContain("自动重试已恢复，大模型继续处理");
});

test("context compaction remains PROCESS through retry scheduling", () => {
	const harness = createHarness();
	harness.emit("auto_compaction_start", { action: "context-full", reason: "overflow" });
	expect(harness.status()).toContain("[PROCESS]</warning> 正在压缩上下文 | context-full");

	harness.emit("auto_compaction_end", {
		action: "context-full",
		aborted: false,
		willRetry: true,
		skipped: false,
	});

	expect(harness.status()).toContain("[PROCESS]</accent> 上下文压缩完成，正在自动继续");
	expect(harness.working()).toBe("[PROCESS] 大模型继续处理");
});

test("idle context compaction returns to READY instead of leaving a stale PROCESS state", () => {
	const harness = createHarness();
	harness.emit("session_start");
	harness.emit("auto_compaction_start", { action: "shake", reason: "idle" });
	harness.emit("auto_compaction_end", {
		action: "shake",
		aborted: false,
		willRetry: false,
		skipped: false,
	});

	expect(harness.status()).toContain("<muted>[READY]</muted>");
	expect(harness.working()).toBeUndefined();
});

test("terminal agent outcomes map to DONE, STOP, and ERROR", () => {
	const completed = createHarness();
	completed.emit("agent_start");
	completed.emit("message_end", { message: assistant() });
	completed.emit("agent_end", { messages: [assistant()] });
	expect(completed.status()).toContain("<success>[DONE]</success>");

	const truncated = createHarness();
	truncated.emit("agent_start");
	truncated.emit("message_end", { message: assistant("length") });
	truncated.emit("agent_end", { messages: [assistant("length")] });
	expect(truncated.status()).toContain("<warning>[STOP]</warning> 本轮因输出长度限制停止");

	const failed = createHarness();
	failed.emit("agent_start");
	failed.emit("message_end", { message: assistant("error") });
	failed.emit("agent_end", { messages: [assistant("error")] });
	expect(failed.status()).toContain("<error>[ERROR]</error> 本轮异常结束");


	const toolStopped = createHarness();
	toolStopped.emit("agent_start");
	toolStopped.emit("message_end", { message: assistant("toolUse") });
	toolStopped.emit("agent_end", { messages: [assistant("toolUse")] });
	expect(toolStopped.status()).toContain("<warning>[STOP]</warning> 本轮在工具调用后停止");
	const missing = createHarness();
	missing.emit("agent_start");
	missing.emit("message_end", { message: { role: "toolResult" } });
	missing.emit("agent_end", { messages: [] });
	expect(missing.status()).toContain("<error>[ERROR]</error> 本轮结束但未收到模型回复");
});

test("agent completion uses the current turn instead of older session messages", () => {
	const harness = createHarness();
	harness.emit("agent_start");
	harness.emit("message_end", { message: assistant() });

	harness.emit("agent_end", { messages: [assistant("error"), assistant()] });

	expect(harness.status()).toContain("<success>[DONE]</success>");
});

test("session navigation resets the turn and returns to READY", () => {
	for (const event of ["session_start", "session_switch", "session_branch", "session_tree"]) {
		const harness = createHarness();
		harness.emit("agent_start");
		harness.emit("tool_execution_start", { toolCallId: "read", toolName: "read" });

		harness.emit(event);

		expect(harness.status()).toContain("<muted>[READY]</muted>");
		expect(harness.working()).toBeUndefined();
	}
});

test("session shutdown clears both working text and the status widget", () => {
	const harness = createHarness();
	harness.emit("agent_start");

	harness.emit("session_shutdown");

	expect(harness.working()).toBeUndefined();
	expect(harness.widgets.at(-1)).toEqual({
		key: "output-clarity-status",
		lines: undefined,
		options: undefined,
	});
});
