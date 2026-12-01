import type { OrchestratorResult } from "@agentdesk/agent-core";
import type { HubResult } from "@agentdesk/integrations";
import type { TaskService } from "../tasks";
import type { AutomationStatus } from "@agentdesk/shared";
import { z } from "zod";
import { addRunTime } from "./budgets";
import { waitingReceipt } from "./run-waiting";
import { stableId, type AutoloopStore, type OutboxCommand, type RunLink } from "./store";

const StoredReceipt = z.object({
  outcome: z.enum(["done", "nothing", "failed", "cancelled"]),
  summary: z.string().optional(),
  error: z.string().optional(),
});

function receiptStatus(
  result: HubResult,
  attempt: number,
  authorization: boolean,
): AutomationStatus {
  if (result.outcome === "failed") return attempt >= 10 ? "needs_attention" : "retry_scheduled";
  if (result.outcome === "cancelled") return "cancelled";
  if (result.later?.length) return "waiting_timer";
  if (result.ask?.length) return authorization ? "waiting_authorization" : "waiting_input";
  return "completed";
}

export function executionReceipt(
  link: RunLink,
  result: OrchestratorResult,
  usage: HubResult["usage"],
): HubResult {
  const receipt: HubResult =
    result.status === "suspended"
      ? waitingReceipt(link, result.suspension)
      : { outcome: "done", session: link.session, summary: result.text.slice(0, 500) };
  return { ...receipt, usage };
}

export async function recordRunReceipt(
  store: AutoloopStore,
  tasks: TaskService,
  link: RunLink,
  result: HubResult,
  elapsedMs = 0,
): Promise<string> {
  const id = stableId("result", link.id);
  return tasks.transaction(async () => {
    store.assertEpoch();
    // 原回执保存后，重试只应重发原文，预算也仅记一次。
    if (store.outbox.get(id)) return id;
    const checkpoint = store.checkpoints.get(link.taskId)?.checkpoint;
    addRunTime(store, link.taskId, elapsedMs);
    store.enqueue({
      id,
      operation: "result",
      target: link.remoteRunId,
      linkId: link.id,
      body: JSON.stringify(result),
      outcome: {
        status: receiptStatus(
          result,
          link.attempt,
          checkpoint?.suspension?.kind === "authorization",
        ),
        text: checkpoint?.text ?? result.summary ?? "",
        toolCalls: checkpoint?.toolCalls ?? [],
      },
    });
    return id;
  });
}

export async function settleRunForReview(
  store: AutoloopStore,
  tasks: TaskService,
  link: RunLink,
  message: string,
  elapsedMs = 0,
): Promise<void> {
  // 恢复入口、已消耗的预算和用户可见状态应同时提交。
  await tasks.transaction(async () => {
    store.assertEpoch();
    addRunTime(store, link.taskId, elapsedMs);
    store.links.put({ ...link, state: "attention" });
    await tasks.finalizeRunDirect(link.runId, { status: "failed", resultError: message });
    await tasks.setAutomationStatus(link.taskId, "needs_attention", link.runId);
  });
}

/** 只有 Hub 确认接收后才推进公开状态；重发回执也走同一事务。 */
export async function settleReceipt(
  store: AutoloopStore,
  tasks: TaskService,
  entry: OutboxCommand,
): Promise<void> {
  const { linkId } = entry;
  if (entry.operation !== "result" || entry.status !== "delivered" || !linkId) return;
  await tasks.transaction(async () => {
    store.assertEpoch();
    const link = store.links.get(linkId);
    if (!link || link.state === "submitted") return;
    const result = StoredReceipt.parse(JSON.parse(entry.body));
    const cancelled = result.outcome === "cancelled" || Boolean(store.stopped.get(link.taskId));
    const status = cancelled ? "cancelled" : result.outcome === "failed" ? "failed" : "succeeded";
    await tasks.finalizeRunDirect(link.runId, {
      status,
      resultText: entry.outcome?.text ?? result.summary,
      resultError: result.error,
      toolCalls: entry.outcome?.toolCalls,
    });
    await tasks.setAutomationStatus(
      link.taskId,
      cancelled ? "cancelled" : (entry.outcome?.status ?? "needs_attention"),
      link.runId,
    );
    await tasks.appendEvent({
      taskId: link.taskId,
      runId: link.runId,
      event: { type: "run_ended", runId: link.runId, status },
    });
    store.links.put({ ...link, state: "submitted" });
  });
}
