import { AutoloopClientError, type AutoloopClient } from "@agentdesk/integrations";
import { AppError, ErrorCode } from "@agentdesk/shared";
import { z } from "zod";
import type { SecretStore } from "../../secrets";
import type { TaskService } from "../tasks";
import { settleReceipt, settleRunForReview } from "./receipts";
import type { AutoloopStore, OutboxCommand } from "./store";

const StoredAnswer = z.object({ choice: z.number().optional(), text: z.string().optional() });
const StoredResolution = z.object({ reason: z.string() });
const StoredStart = z.object({ session: z.string() });
const StoppedEffect = z.object({
  what: z.enum(["ask", "notice", "resolve", "later", "events"]),
  reason: z.literal("事项已停止"),
});

function targetOf(entry: OutboxCommand): number {
  if (entry.target === undefined) throw new Error("Outbox target is missing");
  return entry.target;
}

/** Owns in-flight deduplication and delivery of durable commands. */
export class AutoloopOutbox {
  private readonly sending = new Map<string, Promise<OutboxCommand>>();

  constructor(
    private readonly deps: {
      store: AutoloopStore;
      tasks: TaskService;
      secrets: SecretStore;
      client: () => AutoloopClient;
      onHealth: (health: "healthy" | "degraded") => void;
    },
  ) {}

  deliver(id: string): Promise<OutboxCommand> {
    const pending = this.sending.get(id);
    if (pending) return pending;
    const promise = this.send(id).finally(() => this.sending.delete(id));
    this.sending.set(id, promise);
    return promise;
  }

  async flush(): Promise<void> {
    const { store, tasks } = this.deps;
    for (const entry of store.outbox.list()) {
      if (entry.status === "delivered" && entry.operation === "result")
        await settleReceipt(store, tasks, entry);
    }
    for (const entry of store.outbox.list()) {
      if (entry.status !== "pending") continue;
      try {
        await this.deliver(entry.id);
      } catch {
        // A failure in one command leaves other commands available for delivery.
      }
    }
  }

  async drain(): Promise<void> {
    await Promise.allSettled(this.sending.values());
  }

  private async send(id: string): Promise<OutboxCommand> {
    const { store, tasks, onHealth } = this.deps;
    store.assertEpoch();
    const entry = store.outbox.get(id);
    if (!entry) throw new AppError(ErrorCode.NotFound, "待发送命令不存在");
    if (entry.status === "delivered") {
      await settleReceipt(store, tasks, entry);
      return entry;
    }
    if (entry.status === "conflict")
      throw new AppError(ErrorCode.Conflict, "命令与已接受的结果冲突，需要处理");
    const response = await this.sendCommand(this.deps.client(), entry).catch(
      async (error: unknown) => {
        if (!store.ownsEpoch()) throw error;
        onHealth("degraded");
        if (
          error instanceof AppError ||
          (error instanceof AutoloopClientError && [400, 401, 403, 409].includes(error.status))
        )
          await this.recordConflict(entry);
        throw new AppError(
          ErrorCode.IntegrationFailed,
          "后台暂时无法确认操作，已保留记录，请稍后重试",
        );
      },
    );
    const confirmed = await tasks.transaction(async () => {
      store.assertEpoch();
      const confirmed = store.outbox.put({ ...entry, status: "delivered", response });
      await settleReceipt(store, tasks, confirmed);
      if (entry.operation === "answer") {
        const answer = store.answers.list().find((item) => item.commandId === entry.id);
        const card = answer ? store.cards.get(answer.cardId) : undefined;
        if (card && answer) store.cards.put({ ...card, answerId: answer.answerId });
      }
      return confirmed;
    });
    onHealth("healthy");
    return confirmed;
  }

  private async recordConflict(entry: OutboxCommand): Promise<void> {
    const { store, tasks } = this.deps;
    await tasks.transaction(async () => {
      store.assertEpoch();
      store.outbox.put({ ...entry, status: "conflict" });
      const link = entry.linkId ? store.links.get(entry.linkId) : undefined;
      if (!link) return;
      if (entry.operation === "result") {
        await settleRunForReview(store, tasks, link, "执行回执有冲突，请核实任务");
      } else {
        await tasks.setAutomationStatus(link.taskId, "needs_attention", link.runId);
      }
    });
  }

  private async sendCommand(client: AutoloopClient, entry: OutboxCommand): Promise<unknown> {
    switch (entry.operation) {
      case "event":
        return client.sendEvent(entry.body);
      case "answer":
        return this.sendAnswer(client, entry);
      case "resolve": {
        const { reason } = StoredResolution.parse(JSON.parse(entry.body));
        await client.resolveCard(targetOf(entry), reason);
        return { ok: true };
      }
      case "cancel":
        await client.cancelRun(targetOf(entry));
        return { ok: true };
      case "started":
      case "result": {
        const token = this.deps.secrets.get(`autoloop:run:${entry.linkId}`);
        if (!token) throw new AppError(ErrorCode.Conflict, "运行凭据缺失，需核实执行状态");
        if (entry.operation === "started") {
          const { session } = StoredStart.parse(JSON.parse(entry.body));
          await client.started(targetOf(entry), token, session);
          return { ok: true };
        }
        const receipt = await client.result(targetOf(entry), token, entry.body);
        // The Hub commits a cancelled run and reports its suppressed effects as rejections.
        const link = entry.linkId ? this.deps.store.links.get(entry.linkId) : undefined;
        const stopped = link && this.deps.store.stopped.get(link.taskId);
        if (
          receipt.rejected.length &&
          (!stopped || !receipt.rejected.every((effect) => StoppedEffect.safeParse(effect).success))
        )
          throw new AppError(ErrorCode.Conflict, "Hub 拒绝部分回执，请核实任务");
        return receipt;
      }
    }
  }

  private async sendAnswer(client: AutoloopClient, entry: OutboxCommand) {
    const target = targetOf(entry);
    const response = await client.answerCard(target, entry.body);
    if (response.changed) return response;
    const observed = this.deps.store.interactionKeys.get(String(target));
    const card =
      observed && (observed.choice !== null || observed.answer !== null)
        ? observed
        : await client.getCard(target);
    const answer = StoredAnswer.parse(JSON.parse(entry.body));
    if (
      !card ||
      card.choice !== (answer.choice ?? null) ||
      card.answer !== (answer.text?.trim() ?? null)
    )
      throw new AppError(ErrorCode.Conflict, "问题已由另一份回答处理或尚无法确认");
    return response;
  }
}
