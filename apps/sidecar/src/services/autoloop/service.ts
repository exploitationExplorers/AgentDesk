import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { realpath } from "node:fs/promises";
import {
  startAutoloopRuntime,
  type AutoloopRuntime,
  type AutoloopRuntimeOptions,
} from "@agentdesk/autoloop-runtime";
import { AutoloopClient, validateWorkspacePath } from "@agentdesk/integrations";
import {
  AppError,
  ErrorCode,
  AutomationBindingInput,
  type AutomationBinding,
  type AutoloopStatus,
  type AutoloopInteractionAnswer,
} from "@agentdesk/shared";
import type { SecretStore } from "../../secrets";
import type { TaskService } from "../tasks";
import { newId, nowIso } from "../../util";
import { stableId, type AutoloopStore } from "./store";
import { projectFact } from "./projection";
import type { AutomationExecutorDeps } from "./executor";
import { AutoloopOutbox } from "./outbox";
import { AutoloopDispatch } from "./dispatch";
import { AutoloopRunAttempts } from "./run-attempt";
import { AutoloopStops } from "./stops";
interface ServiceDeps extends Omit<AutomationExecutorDeps, "store"> {
  store: AutoloopStore;
  secrets: SecretStore;
  dataDir: string;
  runtimeFactory?: (options: AutoloopRuntimeOptions) => Promise<AutoloopRuntime>;
  fetchImpl?: typeof fetch;
}
export class AutoloopService {
  private runtime?: AutoloopRuntime;
  private client?: AutoloopClient;
  private startup?: Promise<void>;
  private timer?: ReturnType<typeof setInterval>;
  private readonly controller = new AbortController();
  private stream?: Promise<void>;
  private closing = false;
  private configTail: Promise<unknown> = Promise.resolve();
  private health: "unknown" | "healthy" | "degraded" | "unavailable" = "unknown";
  private syncedAt: string | null = null;
  private readonly store: AutoloopStore;
  private readonly tasks: TaskService;
  private readonly attempts: AutoloopRunAttempts;
  private readonly outbox: AutoloopOutbox;
  private readonly stops: AutoloopStops;
  private readonly dispatch: AutoloopDispatch;
  constructor(private readonly deps: ServiceDeps) {
    this.store = deps.store;
    this.tasks = deps.tasks;
    this.outbox = new AutoloopOutbox({
      store: deps.store,
      tasks: deps.tasks,
      secrets: deps.secrets,
      client: () => {
        if (!this.client) throw new Error("Autoloop Hub client is unavailable");
        return this.client;
      },
      onHealth: (health) => {
        this.health = health;
        if (health === "healthy") this.syncedAt = nowIso();
      },
    });
    this.attempts = new AutoloopRunAttempts(deps, (id) => this.outbox.deliver(id));
    this.stops = new AutoloopStops({
      store: this.store,
      tasks: this.tasks,
      attempts: this.attempts,
      outbox: this.outbox,
      applyRules: () => this.configure(() => this.runtime!.updateRules(this.rules())),
      cancelSession: (id) => this.runtime!.cancelSession(id),
      abortExecution: (taskId) => this.dispatch.abortExecution(taskId),
    });
    this.dispatch = new AutoloopDispatch({
      ...deps,
      attempts: this.attempts,
      outbox: this.outbox,
      stops: this.stops,
      signal: this.controller.signal,
      onFailure: () => {
        if (!this.closing) this.health = "degraded";
      },
    });
  }
  status(): AutoloopStatus {
    return {
      available: this.health === "healthy",
      mode: this.runtime ? "local" : "disabled",
      protocolVersion: this.runtime ? "v1" : null,
      lastSyncedAt: this.syncedAt,
      connections: this.runtime
        ? [
            {
              id: "local",
              hubId: "local",
              health: this.health,
              protocolVersion: "v1",
              lastSyncedAt: this.syncedAt,
            },
          ]
        : [],
    };
  }
  listBindings() {
    return this.store.bindings.list();
  }
  getBinding(id: string) {
    return this.store.bindings.get(id);
  }
  async listTasks(id: string) {
    return (await this.tasks.list()).filter((t) => t.automationId === id);
  }
  listInteractions(taskId?: string) {
    return this.store.cards.list().filter((c) => !taskId || c.taskId === taskId);
  }
  async start(): Promise<void> {
    if (!this.listBindings().length) return;
    await this.ensureRuntime();
    // Recovery can enqueue rule changes. Binding creation may hold that queue during startup.
    await this.tick();
  }
  private rules(bindings = this.listBindings()) {
    const scheduled = bindings.find((b) => b.enabled && b.schedule);
    return {
      timezone: scheduled?.schedule?.timezone ?? "Asia/Shanghai",
      sources: { agentdesk: { name: "AgentDesk" } },
      agents: {
        agentdesk: { name: "AgentDesk", worker: "agentdesk", use: "agentdesk", access: "edit" },
      },
      channels: {},
      rules: bindings.flatMap((b) => {
        const base = {
          name: b.ruleName,
          to: "agentdesk",
          cwd: b.workspacePolicy.root,
          prompt: b.goal,
          group: b.id,
          parallel: 1,
          tell: "never",
        };
        return [
          {
            ...base,
            when: {
              source: "agentdesk",
              types: [b.enabled ? eventType(b) : `disabled.${b.id.replaceAll("-", "")}`],
            },
          },
          ...(b.schedule
            ? [
                {
                  ...base,
                  name: `${b.ruleName}-schedule`,
                  when: b.enabled
                    ? { cron: b.schedule.cron }
                    : {
                        source: "agentdesk",
                        types: [`disabled.schedule.${b.id.replaceAll("-", "")}`],
                      },
                },
              ]
            : []),
        ];
      }),
    };
  }
  private ensureRuntime(): Promise<void> {
    if (this.closing) throw new AppError(ErrorCode.Conflict, "自动化服务正在退出");
    if (this.client) return Promise.resolve();
    return (this.startup ??= (async () => {
      const credentials = {
        owner: this.credential("owner"),
        worker: this.credential("worker"),
        source: this.credential("source"),
      };
      this.runtime = await (this.deps.runtimeFactory ?? startAutoloopRuntime)({
        dataDir: join(this.deps.dataDir, "autoloop"),
        rules: this.rules(),
        credentials,
        signal: this.controller.signal,
      });
      const client = new AutoloopClient({
        baseUrl: this.runtime.baseUrl,
        credentials,
        fetchImpl: this.deps.fetchImpl,
      });
      await client.health();
      this.controller.signal.throwIfAborted();
      this.store.acquireEpoch();
      this.client = client;
      this.health = "healthy";
      this.stream = this.observe();
      this.timer = setInterval(() => {
        void this.tick();
      }, 1000);
      this.timer.unref();
    })().catch(async (error: unknown) => {
      this.health = "unavailable";
      this.client = undefined;
      await this.runtime?.stop();
      this.runtime = undefined;
      this.startup = undefined;
      throw error;
    }));
  }
  private credential(role: string): string {
    const id = `autoloop:local:${role}`;
    let value = this.deps.secrets.get(id);
    if (!value) {
      value = randomBytes(32).toString("base64url");
      this.deps.secrets.set(id, value);
    }
    return value;
  }
  private configure<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.configTail.then(operation);
    this.configTail = next.catch(() => {});
    return next;
  }
  createBinding(raw: AutomationBindingInput): Promise<AutomationBinding> {
    return this.configure(async () => {
      const input = AutomationBindingInput.parse(raw);
      let root: string;
      try {
        root = validateWorkspacePath(input.workspacePolicy.root);
      } catch {
        throw new AppError(ErrorCode.BadRequest, "工作区必须是合法的本机绝对路径");
      }
      await this.deps.projectInstructions.validateWorkspace(root);
      if (
        input.projectId &&
        (await this.deps.projects.get(input.projectId)).path.toLowerCase() !== root.toLowerCase()
      )
        throw new AppError(ErrorCode.BadRequest, "项目与工作区不一致");
      const timezone = this.listBindings().find((b) => b.enabled && b.schedule)?.schedule?.timezone;
      if (input.schedule && timezone && input.schedule.timezone !== timezone)
        throw new AppError(ErrorCode.BadRequest, `当前本机自动化使用 ${timezone} 时区`);
      await this.ensureRuntime();
      const id = newId();
      const now = nowIso();
      const binding: AutomationBinding = {
        ...input,
        workspacePolicy: { ...input.workspacePolicy, root },
        id,
        automationId: id,
        hubId: "local",
        ruleName: `agentdesk-${id}`,
        enabled: true,
        createdAt: now,
        updatedAt: now,
      };
      // 先持久化意图，重启按此配置恢复；Hub 明确拒绝时才回滚。
      this.store.bindings.put(binding);
      this.store.workspaces.put({ id, realPath: await realpath(root) });
      try {
        await this.runtime!.updateRules(this.rules());
      } catch {
        this.store.bindings.delete(id);
        throw new AppError(ErrorCode.BadRequest, "自动化规则未生效，请检查定时表达式");
      }
      return binding;
    });
  }
  disableBinding(id: string): Promise<AutomationBinding> {
    return this.configure(async () => {
      await this.ensureRuntime();
      const binding = this.requireBinding(id);
      const next = { ...binding, enabled: false, updatedAt: nowIso() };
      this.store.bindings.put(next);
      await this.runtime!.updateRules(this.rules());
      return next;
    });
  }
  async trigger(
    id: string,
    input: {
      eventId: string;
    },
  ) {
    await this.ensureRuntime();
    const binding = this.requireBinding(id);
    if (!binding.enabled) throw new AppError(ErrorCode.Conflict, "自动化已停用");
    const commandId = stableId("event", id, input.eventId);
    const body = JSON.stringify({
      id: `${id}:${stableId(input.eventId)}`,
      type: eventType(binding),
      subject: stableId(id, input.eventId),
      summary: binding.title,
      detail: binding.goal,
    });
    this.store.enqueue({ id: commandId, operation: "event", body, bindingId: id });
    await this.outbox.deliver(commandId);
    void this.tick();
    return { commandId };
  }
  async followupTask(
    taskId: string,
    input: {
      message: string;
      eventId: string;
    },
  ) {
    await this.ensureRuntime();
    const eventId = stableId("followup", taskId, input.eventId);
    const existing = this.store.followups.get(eventId);
    if (existing) {
      if (existing.message !== input.message)
        throw new AppError(ErrorCode.Conflict, "同一请求不能更换修改内容");
      await this.outbox.deliver(existing.commandId);
      return { taskId };
    }
    const task = await this.tasks.get(taskId);
    if (!task?.automationId) throw new AppError(ErrorCode.NotFound, "自动化任务不存在");
    if (task.automationStatus !== "completed" || this.store.stopped.get(taskId))
      throw new AppError(ErrorCode.Conflict, "请等待任务完成后再修改");
    if (this.store.followups.list().some((f) => f.taskId === taskId && !f.consumed))
      throw new AppError(ErrorCode.Conflict, "已有待处理的修改请求");
    const binding = this.requireBinding(task.automationId);
    const type = binding.enabled
      ? eventType(binding)
      : `disabled.${binding.id.replaceAll("-", "")}`;
    this.store.db.transaction(() => {
      this.store.followups.put({
        id: eventId,
        taskId,
        message: input.message,
        commandId: eventId,
        consumed: false,
      });
      this.store.enqueue({
        id: eventId,
        operation: "event",
        bindingId: binding.id,
        body: JSON.stringify({
          id: eventId,
          type,
          subject: stableId(taskId),
          summary: binding.title,
          detail: input.message,
        }),
      });
    });
    await this.outbox.deliver(eventId);
    void this.tick();
    return { taskId };
  }
  async resumeTask(taskId: string) {
    await this.ensureRuntime();
    await this.attempts.prepareResume(taskId);
    void this.tick();
    return { taskId };
  }
  async answerInteraction(id: string, answer: AutoloopInteractionAnswer) {
    await this.ensureRuntime();
    const card = this.store.cards.get(id);
    if (!card) throw new AppError(ErrorCode.NotFound, "问题不存在");
    if (card.kind !== "ask") throw new AppError(ErrorCode.BadRequest, "此卡片不能回答");
    const body = JSON.stringify({
      ...(answer.choice !== undefined ? { choice: answer.choice } : {}),
      ...(answer.text ? { text: answer.text } : {}),
    });
    const key = stableId("answer", id, answer.answerId);
    const commandId = this.store.db.transaction(() => {
      const existing = this.store.answers.get(key);
      if (existing) {
        if (existing.body !== body)
          throw new AppError(ErrorCode.Conflict, "同一回答编号不能提交不同内容");
        return existing.commandId;
      }
      if (card.state !== "open") throw new AppError(ErrorCode.Conflict, "问题已经处理");
      if (card.version !== answer.cardVersion)
        throw new AppError(ErrorCode.Conflict, "问题已更新，请刷新");
      if (answer.choice !== undefined && !card.options[answer.choice])
        throw new AppError(ErrorCode.BadRequest, "选项不存在");
      if (card.taskId && this.store.stopped.get(card.taskId))
        throw new AppError(ErrorCode.Conflict, "自动化已停止");
      if (this.store.answers.list().some((a) => a.cardId === id))
        throw new AppError(ErrorCode.Conflict, "该问题已有待确认的回答");
      this.store.enqueue({ id: key, operation: "answer", body, target: Number(card.remoteCardId) });
      this.store.answers.put({
        id: key,
        cardId: id,
        body,
        commandId: key,
        answerId: answer.answerId,
      });
      return key;
    });
    const sent = await this.outbox.deliver(commandId);
    if (sent.status !== "delivered") throw new AppError(ErrorCode.Conflict, "回答尚未确认");
    const latest = this.store.cards.get(id)!;
    const updated = this.store.cards.put({
      ...latest,
      state: latest.state === "done" ? "done" : "answered",
      answerId: answer.answerId,
      answerText: answer.text ?? card.options[answer.choice ?? -1] ?? null,
      updatedAt: nowIso(),
    });
    void this.tick();
    return updated;
  }
  async cancelTask(taskId: string) {
    await this.ensureRuntime();
    await this.stops.request(taskId);
    return { requested: true };
  }
  private async observe(): Promise<void> {
    while (!this.controller.signal.aborted) {
      try {
        for await (const fact of this.client!.facts(
          this.store.state.get("cursor")?.value ?? 0,
          this.controller.signal,
        ))
          await projectFact(this.store, this.tasks, fact);
      } catch {
        if (!this.controller.signal.aborted) this.health = "degraded";
      }
      if (!this.controller.signal.aborted) await delay(1000, this.controller.signal);
    }
  }
  tick(): Promise<void> {
    return this.client ? this.dispatch.tick(this.client) : Promise.resolve();
  }
  private requireBinding(id: string): AutomationBinding {
    const binding = this.store.bindings.get(id);
    if (!binding) throw new AppError(ErrorCode.NotFound, "自动化不存在");
    return binding;
  }
  async dispose(): Promise<void> {
    this.closing = true;
    clearInterval(this.timer);
    this.controller.abort();
    await this.dispatch.drain();
    await this.startup?.catch(() => {});
    await this.stream;
    await this.stops.drain();
    await this.configTail;
    await this.outbox.drain();
    await this.runtime?.stop();
    this.runtime = undefined;
    this.client = undefined;
  }
}
function eventType(binding: AutomationBinding): string {
  return `automation.${binding.id.replaceAll("-", "")}`;
}
function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
    if (signal.aborted) done();
  });
}
