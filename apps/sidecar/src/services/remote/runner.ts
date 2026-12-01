import { businessDatabase, type BusinessDatabase } from "../../db/business-database";
import { AsyncLocalStorage } from "node:async_hooks";
import type Database from "better-sqlite3";
import {
  AppError,
  ErrorCode,
  RemoteApprovalContext,
  type Approval,
  type RemoteCommand,
  type RemoteScope,
  type RemoteTaskContext,
  type Run,
  type Task,
} from "@agentdesk/shared";
import type { ToolRegistry } from "@agentdesk/agent-core";
import type { ProjectService } from "../projects";
import type { ApprovalService } from "../approvals";
import type { TaskService } from "../tasks";
import type { RemoteGrantStore } from "./grants";
import { payloadDigest } from "./digest";
import { readRemoteTask } from "./task-contexts";
import { RemoteApprovalService } from "./approvals";
import { RepositoryLockManager } from "./repository-locks";
import type { PermissionRuleService } from "../permission-rules";
import { createRestrictedRegistry } from "./tool-restrictions";
import { RemoteWorkspaces } from "./workspaces";
const activeRun = new AsyncLocalStorage<{
  taskId: string;
  runId: string;
}>();
const LEASE_MS = 45000;
export class CloudRunnerService {
  private readonly raw: BusinessDatabase;
  private readonly workspaces: RemoteWorkspaces;
  readonly ready: Promise<void>;
  readonly locks = new RepositoryLockManager();
  constructor(
    raw: Database.Database | BusinessDatabase,
    readonly hostId: string,
    readonly workspaceRoot: string,
    private readonly taskTimeoutMs: number,
    private readonly projects: ProjectService,
    private readonly grants: RemoteGrantStore,
    private readonly approvals: ApprovalService,
    private readonly tasks: () => TaskService,
    private readonly permissionRules: PermissionRuleService,
    officeProjects?: Readonly<Record<string, string>>,
  ) {
    this.raw = businessDatabase(raw);
    this.workspaces = new RemoteWorkspaces(hostId, workspaceRoot, projects, officeProjects);
    this.ready = (async () => {})();
  }
  resolveWorkspace(scope: RemoteScope): Promise<string> {
    return this.workspaces.resolve(scope);
  }
  registerConfiguredWorkspaces(): Promise<void> {
    return this.workspaces.registerConfigured();
  }
  async authorize(command: RemoteCommand, payload: unknown) {
    const authorized = await this.grants.authorize(command, payload);
    if (authorized.hostId !== this.hostId)
      throw new AppError(ErrorCode.Forbidden, "Cloud host mismatch");
    return authorized;
  }
  async context(taskId: string): Promise<RemoteTaskContext> {
    const context = await readRemoteTask(this.raw, taskId);
    if (!context) throw new AppError(ErrorCode.NotFound, "Remote task not found");
    return context;
  }
  async taskContext(
    command: RemoteCommand,
    payload: unknown,
    taskId: string,
    requireSession = true,
  ) {
    const authorized = await this.authorize(command, payload);
    const context = await this.context(taskId);
    if (
      context.userId !== authorized.userId ||
      context.hostId !== authorized.hostId ||
      context.projectId !== authorized.projectId ||
      context.workspaceId !== authorized.workspaceId ||
      context.connectionEpoch !== authorized.connectionEpoch ||
      (requireSession && context.actor.sessionId !== authorized.actor.sessionId)
    )
      throw new AppError(ErrorCode.Forbidden, "Task ownership or session does not match");
    if (Date.parse(context.leaseExpiresAt) <= Date.now())
      throw new AppError(ErrorCode.Forbidden, "Task lease expired");
    return context;
  }
  async assertLease(
    scope: RemoteScope,
    taskId: string,
    sessionId?: string,
  ): Promise<RemoteTaskContext> {
    const context = await this.context(taskId);
    const grant = await this.grants.get(scope);
    if (
      context.userId !== scope.userId ||
      context.hostId !== scope.hostId ||
      context.projectId !== scope.projectId ||
      context.workspaceId !== scope.workspaceId ||
      (sessionId !== undefined && context.actor.sessionId !== sessionId) ||
      !grant ||
      grant.revokedAt ||
      grant.connectionEpoch !== context.connectionEpoch ||
      Date.parse(grant.expiresAt) <= Date.now() ||
      Date.parse(context.leaseExpiresAt) <= Date.now()
    )
      throw new AppError(ErrorCode.Forbidden, "Remote task lease or grant is no longer active");
    return context;
  }
  async assertReadAccess(
    scope: RemoteScope,
    taskId: string,
    epoch: number,
  ): Promise<RemoteTaskContext> {
    const context = await this.context(taskId);
    const grant = await this.grants.get(scope);
    if (
      context.userId !== scope.userId ||
      context.hostId !== scope.hostId ||
      context.projectId !== scope.projectId ||
      context.workspaceId !== scope.workspaceId ||
      !grant ||
      grant.revokedAt ||
      grant.connectionEpoch !== epoch ||
      !grant.capabilities.includes("task.read") ||
      Date.parse(grant.expiresAt) <= Date.now()
    )
      throw new AppError(ErrorCode.Forbidden, "Task read authorization is no longer active");
    return context;
  }
  async authorizeRun(run: Run): Promise<void> {
    const context = await this.context(run.taskId);
    const grant = await this.grants.get(context);
    if (
      !grant ||
      grant.revokedAt ||
      grant.connectionEpoch !== context.connectionEpoch ||
      !grant.capabilities.includes("task.create") ||
      Date.parse(grant.expiresAt) <= Date.now() ||
      Date.parse(context.leaseExpiresAt) <= Date.now()
    )
      throw new AppError(ErrorCode.Forbidden, "Remote task lease or grant is no longer active");
  }
  async withRun<T>(
    run: Run,
    task: Task,
    signal: AbortSignal,
    action: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    await this.authorizeRun(run);
    const context = await this.context(task.id);
    const workspace = await this.resolveWorkspace(context);
    signal.throwIfAborted();
    const leaseController = new AbortController();
    const executionSignal = AbortSignal.any([
      signal,
      leaseController.signal,
      AbortSignal.timeout(this.taskTimeoutMs),
    ]);
    const checkLease = setInterval(async () => {
      try {
        await this.authorizeRun(run);
      } catch {
        leaseController.abort(new Error("Remote authorization expired"));
      }
    }, 1000);
    checkLease.unref();
    try {
      return await this.locks.withLock(workspace, run.id, () =>
        activeRun.run({ taskId: task.id, runId: run.id }, async () => {
          await this.authorizeRun(run);
          return action(executionSignal);
        }),
      );
    } finally {
      clearInterval(checkLease);
    }
  }
  async assertActiveRun(): Promise<{
    taskId: string;
    runId: string;
    context: RemoteTaskContext;
    workspace: string;
  }> {
    const active = activeRun.getStore();
    if (!active) throw new AppError(ErrorCode.Forbidden, "Tool is outside an authorized cloud run");
    const context = await this.context(active.taskId);
    const grant = await this.grants.get(context);
    if (
      !grant ||
      grant.revokedAt ||
      grant.connectionEpoch !== context.connectionEpoch ||
      !grant.capabilities.includes("task.create") ||
      Date.parse(grant.expiresAt) <= Date.now() ||
      Date.parse(context.leaseExpiresAt) <= Date.now()
    )
      throw new AppError(ErrorCode.Forbidden, "Remote task lease or grant is no longer active");
    const workspace = await this.workspaces.resolveForActiveRun(context.projectId);
    return { ...active, context, workspace };
  }
  async bindApproval(approval: Approval, task: Task): Promise<void> {
    const context = await this.context(task.id);
    const digest = payloadDigest({
      kind: approval.kind,
      title: approval.title,
      detail: approval.detail,
      payload: approval.payload,
    });
    await new RemoteApprovalService(this.raw, this.approvals).attach(
      RemoteApprovalContext.parse({
        approvalId: approval.id,
        userId: context.userId,
        hostId: context.hostId,
        projectId: context.projectId,
        workspaceId: context.workspaceId,
        operationId: context.operationId,
        taskId: task.id,
        action: "approval.resolve",
        actionDigest: digest,
        version: 1,
        expiresAt: new Date(Date.now() + 5 * 60000).toISOString(),
        resolvedBy: null,
        decision: null,
      }),
    );
  }
  async requiresPlan(task: Task): Promise<boolean> {
    if (!task.requiresPlanApproval) return false;
    const plan = await this.tasks().latestArtifact(task.id, "plan");
    if (!plan) return true;
    const ids = (await this.raw
      .prepare("SELECT approval_id FROM remote_approval_contexts WHERE task_id=? AND decision=1")
      .all(task.id)) as Array<{
      approval_id: string;
    }>;
    const approved = await Promise.all(
      ids.map(async ({ approval_id }) => {
        const approval = await this.approvals.get(approval_id);
        const payload = approval?.payload as
          | {
              artifactId?: string;
            }
          | undefined;
        return (
          approval?.kind === "plan" &&
          approval.status === "approved" &&
          payload?.artifactId === plan.id
        );
      }),
    );
    return !approved.some(Boolean);
  }
  async renewLease(
    command: RemoteCommand,
    payload: {
      taskId: string;
      leaseExpiresAt: string;
    },
  ): Promise<RemoteTaskContext> {
    const current = await this.taskContext(command, payload, payload.taskId);
    const grant = await this.grants.get(current);
    const expiry = Date.parse(payload.leaseExpiresAt);
    const now = Date.now();
    if (!grant || expiry > now + LEASE_MS || expiry > Date.parse(grant.expiresAt))
      throw new AppError(ErrorCode.BadRequest, "Lease duration exceeds the grant limit");
    const updated = await this.raw
      .transaction(async () => {
        const taskUpdate = await this.raw
          .prepare(
            `UPDATE remote_task_contexts SET lease_expires_at=? WHERE task_id=? AND session_id=? AND connection_epoch=?`,
          )
          .run(
            payload.leaseExpiresAt,
            payload.taskId,
            command.actor.sessionId,
            command.connectionEpoch,
          );
        return taskUpdate;
      })
      .immediate();
    if (updated.changes !== 1)
      throw new AppError(ErrorCode.Conflict, "Task lease changed concurrently");
    if (expiry <= now) {
      const task = await this.tasks().get(payload.taskId);
      if (task?.currentRunId) await this.tasks().requestCancel(task.currentRunId);
    }
    return await this.context(payload.taskId);
  }
  restrictedRegistry(source: ToolRegistry): ToolRegistry {
    return createRestrictedRegistry(source, {
      projects: this.projects,
      permissionRules: this.permissionRules,
      assertActiveRun: () => this.assertActiveRun(),
    });
  }
}
