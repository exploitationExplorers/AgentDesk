import type { Run } from "@agentdesk/shared";
import { newId, nowIso } from "../util";

export interface CreateRunInput {
  executionOwner?: NonNullable<Run["executionOwner"]>;
  taskId: string;
  parentRunId?: string | null;
  kind: Run["kind"];
  agent: Run["agent"];
  trigger: Run["trigger"];
  idempotencyKey?: string | null;
  input: Run["input"];
  inheritWorkspace?: boolean;
  /** 已持有会话执行锁的聊天入口仍须通过活动 Run 校验。 */
  conversationLockHeld?: boolean;
}

export function newQueuedRun(input: CreateRunInput, workspace: string | undefined): Run {
  return {
    id: newId(),
    taskId: input.taskId,
    parentRunId: input.parentRunId ?? null,
    kind: input.kind,
    agent: input.agent,
    status: "queued",
    trigger: input.trigger,
    idempotencyKey: input.idempotencyKey ?? null,
    executionOwner: input.executionOwner ?? "local",
    input: { ...input.input, ...(workspace ? { workspace } : {}) },
    resultText: null,
    resultError: null,
    toolCalls: null,
    cancelRequested: false,
    cancelRequestedAt: null,
    startedAt: null,
    endedAt: null,
    createdAt: nowIso(),
  };
}
