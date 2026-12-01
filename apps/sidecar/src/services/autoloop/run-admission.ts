import type { HubJob } from "@agentdesk/integrations";
import { AppError, ErrorCode, type Conversation } from "@agentdesk/shared";
import { Collection } from "../../db/collection";
import { newId, nowIso } from "../../util";
import { ConversationStore } from "../conversation-store";
import type { TaskService } from "../tasks";
import { stableId, type AutoloopStore, type RunLink } from "./store";

export async function admitRun(
  store: AutoloopStore,
  tasks: TaskService,
  job: HubJob,
  claim: string,
): Promise<RunLink> {
  const binding = store.bindings
    .list()
    .find((b) => job.rule.name === b.ruleName || job.rule.name === `${b.ruleName}-schedule`);
  if (!binding) throw new AppError(ErrorCode.Conflict, "Hub 工作没有可信绑定");
  const id = stableId("local", job.run, job.attempt);
  return await tasks.transaction(async () => {
    store.assertEpoch();
    const existing = store.links.get(id);
    if (existing) return existing;
    const conversations = new ConversationStore(store.db);
    const followup = store.followups
      .list()
      .find((f) => !f.consumed && job.context.events.some((e) => e.id === f.id));
    let task = job.session
      ? await tasks.findByConversation(job.session)
      : followup
        ? await tasks.get(followup.taskId)
        : undefined;
    if (job.session && !task) throw new AppError(ErrorCode.Conflict, "原会话不存在，不能从头重做");
    if (!task) {
      const conversationId = newId();
      new Collection<Conversation>(store.db, "conversations").put({
        id: conversationId,
        title: binding.title,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      });
      task = await tasks.create({
        goal: binding.goal,
        title: binding.title,
        conversationId,
        requiresPlanApproval: false,
        automationId: binding.id,
      });
      await conversations.insertMessage({
        id: newId(),
        conversationId,
        role: "user",
        agent: null,
        content: binding.goal,
        toolCalls: [],
        createdAt: nowIso(),
      });
    }
    const taskId = task.id;
    const previous = store.links.list().filter((link) => link.taskId === taskId);
    if (task.automationId !== binding.id)
      throw new AppError(ErrorCode.Conflict, "续办会话与绑定不一致");
    if (followup && !store.stopped.get(task.id)) {
      const saved = store.checkpoints.get(task.id)?.checkpoint;
      if (!saved || saved.phase !== "completed")
        throw new AppError(ErrorCode.Conflict, "原事项尚未完成，无法追加修改");
      store.saveCheckpoint(task.id, {
        ...saved,
        revision: saved.revision + 1,
        phase: "model",
        text: "",
        pendingCalls: [],
        nextToolIndex: 0,
        messages: [
          ...saved.messages,
          { role: "user", content: followup.message, timestamp: Date.now() },
        ],
      });
      await conversations.insertMessage({
        id: newId(),
        conversationId: task.conversationId,
        role: "user",
        agent: null,
        content: followup.message,
        toolCalls: [],
        createdAt: nowIso(),
      });
      store.followups.put({ ...followup, consumed: true });
    }
    for (const old of previous) {
      const run = await tasks.getRun(old.runId);
      if (run && ["queued", "running"].includes(run.status))
        await tasks.finalizeRunDirect(run.id, {
          status: "failed",
          resultError: "上一轮执行已交由后台恢复核实",
        });
    }
    const run = await tasks.createRun({
      taskId: task.id,
      kind: "root",
      agent: "orchestrator",
      trigger: job.session ? "resume" : "create",
      executionOwner: "autoloop",
      idempotencyKey: `autoloop:${id}`,
      input: { userMessage: binding.goal, workspace: binding.workspacePolicy.root },
    });
    const { token: _token, ...safeJob } = job;
    return store.links.put({
      id,
      bindingId: binding.id,
      remoteRunId: job.run,
      attempt: job.attempt,
      taskId: task.id,
      runId: run.id,
      session: task.conversationId,
      job: safeJob,
      claim,
      state: "prepared",
    });
  });
}
