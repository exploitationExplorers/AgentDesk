import type { DurableAgentOptions, DurableSuspension } from "@agentdesk/agent-core";
import type { HubJob, HubResult } from "@agentdesk/integrations";
import { stableId, type AutoloopStore, type RunLink } from "./store";
import { suspensionTimer } from "./timers";

type WaitingDecision =
  | { kind: "resume"; resume: NonNullable<DurableAgentOptions["resume"]> }
  | { kind: "wait"; receipt: HubResult };

export function resumeWaitingRun(
  store: AutoloopStore,
  link: RunLink,
  suspension: DurableSuspension,
  context: HubJob["context"],
): WaitingDecision {
  const interactionId = suspension.id;
  const key = stableId(link.taskId, interactionId);
  if (suspensionTimer(suspension)) {
    return context.timers.some((timer) => timer.key === key)
      ? { kind: "resume", resume: { interactionId, value: "时间已到" } }
      : { kind: "wait", receipt: waitingReceipt(link, suspension) };
  }

  // Hub 会重放会话的旧回答。卡片必须同时属于当前任务和当前挂起点。
  const taskCards = new Set(
    store.cards
      .list()
      .filter((card) => card.taskId === link.taskId)
      .map((card) => card.remoteCardId),
  );
  const answer = context.answers.find(({ card }) => {
    const id = String(card);
    return taskCards.has(id) && store.interactionKeys.get(id)?.key.endsWith(`:${key}`);
  });
  if (!answer) return { kind: "wait", receipt: waitingReceipt(link, suspension) };
  const value =
    suspension.kind === "authorization"
      ? answer.choice === 0
      : [answer.choice === null ? "" : answer.options[answer.choice], answer.text]
          .filter(Boolean)
          .join("\n");
  return { kind: "resume", resume: { interactionId, value } };
}

export function waitingReceipt(link: RunLink, suspension: DurableSuspension): HubResult {
  const key = stableId(link.taskId, suspension.id);
  const timer = suspensionTimer(suspension);
  if (timer)
    return {
      outcome: "done",
      session: link.session,
      summary: `等待至 ${timer.at}`,
      later: [{ key, ...timer }],
    };

  const { payload } = suspension.request;
  const options =
    payload && typeof payload === "object" && "options" in payload && Array.isArray(payload.options)
      ? payload.options.filter((option): option is string => typeof option === "string").slice(0, 5)
      : [];
  const choices =
    suspension.kind === "authorization"
      ? ["允许这次操作", "拒绝这次操作"]
      : options.length >= 2
        ? options.map((option) => option.slice(0, 200))
        : ["继续当前目标", "需要调整"];
  return {
    outcome: "done",
    session: link.session,
    summary: "等待你确认后继续",
    ask: [
      {
        key,
        title: suspension.request.title.slice(0, 200),
        text: suspension.request.detail.slice(0, 4000),
        options: choices,
      },
    ],
  };
}
