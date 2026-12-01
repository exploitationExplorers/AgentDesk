import {
  AppError,
  ErrorCode,
  REMOTE_LEASE_MS,
  RemoteTaskInput,
  type RemoteCommand,
  type RemoteScope,
  type Run,
} from "@agentdesk/shared";
import { z } from "zod";
import type { BusinessDatabase } from "../../db/business-database";
import type { TaskService } from "../tasks";
import type { RemoteApprovalService } from "./approvals";
import type { RemoteGrantStore } from "./grants";
import type { RemoteOperationStore } from "./operations";
import type { CloudRunnerService } from "./runner";
import { listRemoteTaskIds, renewRemoteTaskContext } from "./task-contexts";
import type { RemoteTaskSubmissionService } from "./task-submissions";

const CancelPayload = z.strictObject({ taskId: z.string(), clientRequestId: z.string() });
const FollowupPayload = CancelPayload.extend({ message: z.string().trim().min(1).max(32000) });
const StoredRun = z.object({ runId: z.string() });

export class RemoteTaskCommands {
  constructor(
    private readonly services: {
      business: BusinessDatabase;
      tasks: TaskService;
      runner: CloudRunnerService;
      grants: RemoteGrantStore;
      approvals: RemoteApprovalService;
      operations: RemoteOperationStore;
      submissions: RemoteTaskSubmissionService;
    },
  ) {}

  async list(scope: RemoteScope) {
    const { business, tasks } = this.services;
    const ids = await listRemoteTaskIds(business, scope);
    return (await Promise.all(ids.map((id) => tasks.get(id)))).filter((task) => !!task);
  }

  async read(scope: RemoteScope, taskId: string) {
    const { tasks, approvals } = this.services;
    const { task, context } = await this.scopedTask(scope, taskId);
    const entries = await approvals.list(scope);
    return {
      task,
      context,
      runs: await tasks.listRuns(task.id),
      approvals: entries.filter((item) => item.context.taskId === task.id),
    };
  }

  async create(command: RemoteCommand, payload: unknown) {
    const input = RemoteTaskInput.parse(payload);
    this.assertRequestId(command, input.clientRequestId);
    const { submissions, tasks } = this.services;
    const accepted = await submissions.submit(command, input);
    if (accepted.run.status === "queued") await tasks.enqueue(accepted.run.id);
    return {
      operation: accepted.operation,
      replayed: accepted.replayed,
      task: accepted.task,
      run: accepted.run,
    };
  }

  async followup(scope: RemoteScope, command: RemoteCommand, payload: unknown) {
    const body = FollowupPayload.parse(payload);
    this.assertRequestId(command, body.clientRequestId);
    const { tasks, runner, grants, business, approvals, operations } = this.services;
    const { task, context } = await this.scopedTask(scope, body.taskId);
    const workspace = await runner.resolveWorkspace(scope);
    // Workspace resolution can yield while the grant or connection is being revoked.
    await runner.authorize(command, payload);
    const accepted = await operations.acceptAsync(
      scope,
      "task.followup",
      body.clientRequestId,
      body,
      async (operationId) => {
        const run = await tasks.createRun({
          taskId: task.id,
          kind: "root",
          agent: task.agent ?? "orchestrator",
          trigger: "followup",
          idempotencyKey: body.clientRequestId,
          input: { userMessage: body.message, workspace },
        });
        const grant = await grants.get(scope);
        if (!grant) throw new AppError(ErrorCode.Forbidden, "Project grant not found");
        const leaseExpiresAt = new Date(
          Math.min(Date.now() + REMOTE_LEASE_MS, Date.parse(grant.expiresAt)),
        ).toISOString();
        await renewRemoteTaskContext(business, context, command, leaseExpiresAt);
        await approvals.expirePendingForTask(scope, task.id);
        return { taskId: task.id, runId: run.id, followupOperationId: operationId };
      },
      (action) => tasks.transaction(action),
    );
    const result = StoredRun.safeParse(accepted.operation.result);
    const run = result.success ? await tasks.getRun(result.data.runId) : undefined;
    if (!run) throw new AppError(ErrorCode.Conflict, "Followup run could not be recovered");
    if (run.status === "queued") await tasks.enqueue(run.id);
    return {
      operation: accepted.operation,
      replayed: accepted.replayed,
      task: await tasks.get(task.id),
      run,
    };
  }

  async cancel(scope: RemoteScope, command: RemoteCommand, payload: unknown) {
    const body = CancelPayload.parse(payload);
    this.assertRequestId(command, body.clientRequestId);
    const { tasks, operations } = this.services;
    const { task } = await this.scopedTask(scope, body.taskId);
    return await tasks.transaction(async () => {
      const accepted = await operations.accept(
        scope,
        "task.cancel",
        body.clientRequestId,
        body,
        () => ({ taskId: task.id, runId: task.currentRunId }),
      );
      const result = StoredRun.safeParse(accepted.operation.result);
      let run: Run | undefined;
      if (result.success && result.data.runId) {
        const { runId } = result.data;
        run = accepted.replayed ? await tasks.getRun(runId) : await tasks.requestCancel(runId);
        // A cancellation recorded by earlier versions may have failed before updating the run.
        if (accepted.replayed && run && !run.cancelRequested)
          run = await tasks.requestCancel(run.id);
      }
      return {
        operation: accepted.operation,
        replayed: accepted.replayed,
        task,
        run: run ?? null,
        cancelRequested: run?.cancelRequested ?? false,
      };
    });
  }

  private assertRequestId(command: RemoteCommand, requestId: string) {
    if (requestId !== command.requestId)
      throw new AppError(ErrorCode.BadRequest, "Request ID mismatch");
  }

  private async scopedTask(scope: RemoteScope, taskId: string) {
    const { tasks, runner } = this.services;
    const context = await runner.context(taskId);
    if (
      context.userId !== scope.userId ||
      context.hostId !== scope.hostId ||
      context.projectId !== scope.projectId ||
      context.workspaceId !== scope.workspaceId
    )
      throw new AppError(ErrorCode.NotFound, "Task not found");
    const task = await tasks.get(taskId);
    if (!task) throw new AppError(ErrorCode.NotFound, "Task not found");
    return { task, context };
  }
}
