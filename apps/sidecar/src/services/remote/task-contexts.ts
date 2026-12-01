import { businessDatabase, type BusinessDatabase } from "../../db/business-database";
import type Database from "better-sqlite3";
import { RemoteTaskContext, type RemoteCommand, type RemoteScope } from "@agentdesk/shared";
import { z } from "zod";

const taskIdRows = z.array(z.object({ task_id: z.string() }));

export async function attachRemoteTask(
  database: Database.Database | BusinessDatabase,
  input: RemoteTaskContext,
): Promise<void> {
  const raw = businessDatabase(database);
  const context = RemoteTaskContext.parse(input);
  await raw
    .prepare(
      `INSERT INTO remote_task_contexts
    (task_id,operation_id,user_id,host_id,project_id,workspace_id,session_id,recent_auth_at,executor,connection_epoch,lease_expires_at)
    VALUES (@taskId,@operationId,@userId,@hostId,@projectId,@workspaceId,@sessionId,@recentAuthAt,@executor,@connectionEpoch,@leaseExpiresAt)`,
    )
    .run({ ...context, ...context.actor });
}

export async function readRemoteTask(
  database: Database.Database | BusinessDatabase,
  taskId: string,
): Promise<RemoteTaskContext | undefined> {
  const raw = businessDatabase(database);
  const row = (await raw
    .prepare(
      `SELECT task_id AS taskId,operation_id AS operationId,user_id AS userId,host_id AS hostId,
    project_id AS projectId,workspace_id AS workspaceId,session_id AS sessionId,recent_auth_at AS recentAuthAt,
    executor,connection_epoch AS connectionEpoch,lease_expires_at AS leaseExpiresAt FROM remote_task_contexts WHERE task_id=?`,
    )
    .get(taskId)) as
    (Omit<RemoteTaskContext, "actor"> & { sessionId: string; recentAuthAt: string }) | undefined;
  if (!row) return undefined;
  const { sessionId, recentAuthAt, ...context } = row;
  return RemoteTaskContext.parse({
    ...context,
    actor: { userId: row.userId, sessionId, recentAuthAt },
  });
}

export async function listRemoteTaskIds(raw: BusinessDatabase, scope: RemoteScope) {
  const rows = await raw
    .prepare(
      `SELECT task_id FROM remote_task_contexts WHERE user_id=? AND host_id=? AND project_id=? AND workspace_id=? ORDER BY rowid DESC`,
    )
    .all(scope.userId, scope.hostId, scope.projectId, scope.workspaceId);
  return taskIdRows.parse(rows).map((row) => row.task_id);
}

export async function renewRemoteTaskContext(
  raw: BusinessDatabase,
  context: RemoteTaskContext,
  command: RemoteCommand,
  leaseExpiresAt: string,
) {
  await raw
    .prepare(
      `UPDATE remote_task_contexts SET session_id=?,recent_auth_at=?,lease_expires_at=?,connection_epoch=? WHERE task_id=? AND session_id=?`,
    )
    .run(
      command.actor.sessionId,
      command.actor.recentAuthAt,
      leaseExpiresAt,
      command.connectionEpoch,
      context.taskId,
      context.actor.sessionId,
    );
}
