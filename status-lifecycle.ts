import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { clearStatus, showStatus } from "./status-widget";

type AssistantStopReason = "stop" | "length" | "toolUse" | "error" | "aborted";

function compact(text: string | undefined, maxLength = 56): string {
	if (!text) return "";
	const normalized = text.replace(/\s+/g, " ").trim();
	return normalized.length <= maxLength ? normalized : `${normalized.slice(0, maxLength - 3)}...`;
}

function elapsed(startedAt: number | undefined, endedAt: number): string {
	if (startedAt === undefined) return "";
	const seconds = Math.max(0, endedAt - startedAt) / 1000;
	return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`;
}

function setWorkingMessage(ctx: ExtensionContext, message?: string): void {
	if (ctx.hasUI) ctx.ui.setWorkingMessage(message);
}

export function installStatusLifecycle(
	pi: ExtensionAPI,
	now: () => number = () => Date.now(),
): void {
	let startedAt: number | undefined;
	let runActive = false;
	let toolCalls = 0;
	let failedTools = 0;
	let stopReason: AssistantStopReason | undefined;
	const activeTools = new Map<string, string>();

	const resetTurn = (): void => {
		runActive = false;
		startedAt = undefined;
		toolCalls = 0;
		failedTools = 0;
		stopReason = undefined;
		activeTools.clear();
	};
	const showReady = (ctx: ExtensionContext): void => {
		resetTurn();
		setWorkingMessage(ctx);
		showStatus(
			ctx,
			"READY",
			"[MODEL] 大模型输出 | [PROCESS] 执行过程 | [FINAL] 结束总结",
			"muted",
		);
	};
	const showRemainingTools = (ctx: ExtensionContext, completedTool: string, failed: boolean): void => {
		const remaining = activeTools.size;
		setWorkingMessage(ctx, `[PROCESS] ${remaining} 个工具执行中`);
		showStatus(
			ctx,
			"PROCESS",
			`${completedTool} ${failed ? "执行失败" : "已完成"} | 仍有 ${remaining} 个工具执行中`,
			failed ? "error" : "warning",
		);
	};
	const stats = (): string => {
		const toolStats = failedTools > 0
			? `${toolCalls} 次工具调用，${failedTools} 次失败`
			: `${toolCalls} 次工具调用`;
		return [elapsed(startedAt, now()), toolStats].filter(Boolean).join(" | ");
	};

	pi.on("session_start", (_event, ctx) => showReady(ctx));
	pi.on("session_switch", (_event, ctx) => showReady(ctx));
	pi.on("session_branch", (_event, ctx) => showReady(ctx));
	pi.on("session_tree", (_event, ctx) => showReady(ctx));

	pi.on("agent_start", (_event, ctx) => {
		resetTurn();
		startedAt = now();
		runActive = true;
		setWorkingMessage(ctx, "[PROCESS] 大模型正在处理");
		showStatus(ctx, "PROCESS", "大模型正在处理，工具调用会显示为独立卡片", "accent");
	});

	pi.on("message_start", (event, ctx) => {
		if (event.message.role !== "assistant") return;
		showStatus(ctx, "MODEL", "以下流式文字来自大模型，等待 [DONE] 后再视为结束", "accent");
	});

	pi.on("message_end", (event) => {
		if (event.message.role === "assistant") stopReason = event.message.stopReason;
	});

	pi.on("tool_execution_start", (event, ctx) => {
		const intent = compact(event.intent);
		const detail = intent ? `${event.toolName} | ${intent}` : event.toolName;
		if (!activeTools.has(event.toolCallId)) toolCalls += 1;
		activeTools.set(event.toolCallId, event.toolName);
		if (activeTools.size === 1) {
			setWorkingMessage(ctx, `[PROCESS] ${event.toolName}`);
			showStatus(ctx, "PROCESS", `正在执行 ${detail}`, "warning");
			return;
		}

		const names = compact([...activeTools.values()].join(", "));
		setWorkingMessage(ctx, `[PROCESS] ${activeTools.size} 个工具执行中`);
		showStatus(ctx, "PROCESS", `正在执行 ${activeTools.size} 个工具 | ${names}`, "warning");
	});

	pi.on("tool_execution_end", (event, ctx) => {
		const wasActive = activeTools.delete(event.toolCallId);
		if (event.isError && wasActive) failedTools += 1;
		if (activeTools.size > 0) {
			showRemainingTools(ctx, event.toolName, event.isError);
			return;
		}

		setWorkingMessage(ctx, "[PROCESS] 大模型正在处理工具结果");
		if (event.isError) {
			showStatus(ctx, "PROCESS", `${event.toolName} 执行失败，大模型正在处理错误`, "error");
			return;
		}
		if (failedTools > 0) {
			showStatus(ctx, "PROCESS", `工具执行结束，包含 ${failedTools} 次失败，大模型正在处理结果`, "warning");
			return;
		}
		showStatus(ctx, "PROCESS", `${event.toolName} 已完成，大模型继续处理`, "accent");
	});

	pi.on("auto_retry_start", (event, ctx) => {
		const delay = event.delayMs < 1000 ? `${event.delayMs}ms` : `${(event.delayMs / 1000).toFixed(1)}s`;
		setWorkingMessage(ctx, "[PROCESS] 等待自动重试");
		showStatus(
			ctx,
			"PROCESS",
			`模型请求失败，${delay} 后进行第 ${event.attempt}/${event.maxAttempts} 次重试`,
			"warning",
		);
	});

	pi.on("auto_retry_end", (event, ctx) => {
		setWorkingMessage(ctx, "[PROCESS] 大模型继续处理");
		showStatus(
			ctx,
			"PROCESS",
			event.success ? "自动重试已恢复，大模型继续处理" : "自动重试已结束，正在确认最终状态",
			event.success ? "accent" : "warning",
		);
	});

	pi.on("auto_compaction_start", (event, ctx) => {
		setWorkingMessage(ctx, "[PROCESS] 正在压缩上下文");
		showStatus(ctx, "PROCESS", `正在压缩上下文 | ${event.action}`, "warning");
	});

	pi.on("auto_compaction_end", (event, ctx) => {
		if (!runActive && !event.willRetry) {
			showReady(ctx);
			return;
		}
		setWorkingMessage(ctx, "[PROCESS] 大模型继续处理");
		const message = event.aborted
			? "上下文压缩已中止，正在恢复"
			: event.willRetry
				? "上下文压缩完成，正在自动继续"
				: event.skipped
					? "无需压缩上下文，大模型继续处理"
					: "上下文压缩完成，大模型继续处理";
		showStatus(ctx, "PROCESS", message, event.aborted ? "warning" : "accent");
	});

	pi.on("agent_end", (event, ctx) => {
		activeTools.clear();
		if (event.willContinue) {
			setWorkingMessage(ctx, "[PROCESS] 正在自动继续");
			showStatus(ctx, "PROCESS", "正在自动继续，当前内容还不是最终总结", "warning");
			return;
		}

		runActive = false;
		setWorkingMessage(ctx);
		const terminalReason = stopReason;
		const summary = stats();
		if (terminalReason === "error" || terminalReason === undefined) {
			const reason = terminalReason === undefined ? "本轮结束但未收到模型回复" : "本轮异常结束";
			showStatus(ctx, "ERROR", `${reason} | ${summary}`, "error");
			return;
		}
		if (terminalReason === "aborted" || terminalReason === "length" || terminalReason === "toolUse") {
			const reason = terminalReason === "length"
				? "本轮因输出长度限制停止"
				: terminalReason === "toolUse"
					? "本轮在工具调用后停止"
					: "本轮已停止";
			showStatus(ctx, "STOP", `${reason} | ${summary}`, "warning");
			return;
		}
		showStatus(ctx, "DONE", `本轮完成 | ${summary} | [FINAL] 原始回复已深色高亮`, "success");
	});

	pi.on("session_shutdown", (_event, ctx) => {
		resetTurn();
		setWorkingMessage(ctx);
		clearStatus(ctx);
	});
}
