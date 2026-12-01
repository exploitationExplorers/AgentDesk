import type { DurableCheckpoint } from "@agentdesk/agent-core";
import type { HubResult } from "@agentdesk/integrations";
import { AppError, ErrorCode, type AutomationBinding } from "@agentdesk/shared";

import type { AutoloopStore } from "./store";

export const EXECUTION_TIME_EXHAUSTED = "已达到自动化执行时长预算";

export function remainingRunTime(
  store: AutoloopStore,
  binding: AutomationBinding,
  taskId: string,
): number {
  const rounds = store.links.list().filter((link) => link.taskId === taskId).length;
  if (rounds > binding.maxRounds) throw new AppError(ErrorCode.Conflict, "已达到自动化轮次预算");
  const remaining = binding.maxMinutes * 60_000 - (store.budgets.get(taskId)?.elapsedMs ?? 0);
  if (remaining <= 0) throw new AppError(ErrorCode.Conflict, EXECUTION_TIME_EXHAUSTED);
  return remaining;
}

/** 调用方在拥有当前 epoch 的写事务内记账。 */
export function addRunTime(store: AutoloopStore, taskId: string, elapsedMs: number): void {
  if (elapsedMs === 0) return;
  const previous = store.budgets.get(taskId)?.elapsedMs ?? 0;
  store.budgets.put({ id: taskId, elapsedMs: previous + elapsedMs });
}

export function runUsage(
  before: DurableCheckpoint | undefined,
  after: DurableCheckpoint | undefined,
): NonNullable<HubResult["usage"]> {
  const previous = checkpointUsage(before);
  const current = checkpointUsage(after);
  return {
    ...(current.tokens !== null && previous.tokens !== null
      ? { tokens: Math.max(0, current.tokens - previous.tokens) }
      : {}),
    ...(current.costUsd !== null && previous.costUsd !== null
      ? { cost: Math.max(0, current.costUsd - previous.costUsd) }
      : {}),
  };
}

function checkpointUsage(checkpoint?: DurableCheckpoint): {
  tokens: number | null;
  costUsd: number | null;
} {
  let tokens = 0;
  let costUsd = 0;
  let priced = true;
  let counted = true;
  for (const message of checkpoint?.messages ?? []) {
    if (message.role !== "assistant") continue;
    const usage = message.usage;
    if (!usage || !Number.isFinite(usage.totalTokens) || usage.totalTokens <= 0) {
      priced = false;
      counted = false;
      continue;
    }
    tokens += usage.totalTokens;
    // 未配置价格的 Provider 常返回 0；不能将其当成免费用量。
    if (usage.totalTokens > 0 && (!Number.isFinite(usage.cost?.total) || usage.cost.total <= 0))
      priced = false;
    else costUsd += usage.cost?.total ?? 0;
  }
  return { tokens: counted ? tokens : null, costUsd: priced ? costUsd : null };
}

export function assertBudget(binding: AutomationBinding, checkpoint?: DurableCheckpoint): void {
  const usage = checkpointUsage(checkpoint);
  if (
    binding.maxTokens !== undefined &&
    (usage.tokens === null || usage.tokens >= binding.maxTokens)
  )
    throw new AppError(
      ErrorCode.Conflict,
      usage.tokens === null
        ? "模型未提供可靠用量，已停止后续执行"
        : "已达到 Token 预算，已有执行记录已保留",
    );
  if (
    binding.maxCostUsd !== undefined &&
    (usage.costUsd === null || usage.costUsd >= binding.maxCostUsd)
  )
    throw new AppError(
      ErrorCode.Conflict,
      usage.costUsd === null
        ? "模型未提供可靠费用，已停止后续执行"
        : "已达到费用预算，已有执行记录已保留",
    );
}
