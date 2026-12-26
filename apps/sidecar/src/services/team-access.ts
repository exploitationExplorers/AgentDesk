import type { TeamActor, RoomRecord } from "./team-room-record";
import {
  AppError,
  ErrorCode,
  positiveTeamGrant,
  teamCan,
  teamCanRunCode,
  type TeamAccessChange,
  type TeamSurfaceCheck,
  type TeamCapability,
  type TeamMember,
  type TeamRoom,
  type TeamOperation,
  type TeamOperationInput,
  type TeamMessage,
} from "@agentdesk/shared";
import { cancelDiffReviews } from "./team-chat-deliveries";
import { appendTeamMessage } from "./team-discussion";
import { blockAssignedTasks, type LeasedTask } from "./team-task-lease";

interface AccessRecord {
  room: TeamRoom;
  members: TeamMember[];
  tasks: LeasedTask[];
}
export function requireCapability(
  record: AccessRecord,
  memberId: string,
  capability: TeamCapability,
) {
  const member = record.members.find((item) => item.id === memberId);
  if (!member || !teamCan(record.room, member, capability))
    throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
}
export function orderCapability(environment: "test" | "production"): TeamCapability {
  return environment === "test" ? "testOrder" : "productionOrder";
}
export function operationCapability(input: TeamOperation | TeamOperationInput): TeamCapability {
  if (input.tool === "project.goal.update") return "goal";
  if (input.tool === "record.image.update") return "image";
  const environment = "preview" in input ? input.preview.order?.environment : input.environment;
  if (!environment) throw new AppError(ErrorCode.Forbidden, "TEAM_ENVIRONMENT_REQUIRED");
  return orderCapability(environment);
}
export function changeTeamAccess(
  record: AccessRecord & { messages: TeamMessage[] },
  change: TeamAccessChange,
) {
  const policy = (record.room.access ??= { revision: 0, rules: [] });
  if (policy.revision !== change.revision)
    throw new AppError(ErrorCode.Conflict, "TEAM_POLICY_CHANGED");
  if (change.kind === "grant") {
    const { role, capability, grant } = change;
    if (grant !== "deny" && grant !== positiveTeamGrant(capability))
      throw new AppError(ErrorCode.BadRequest, "TEAM_GRANT_INVALID");
    policy.rules = policy.rules.filter(
      (rule) => rule.role !== role || rule.capability !== capability,
    );
    policy.rules.push({ role, capability, grant });
  } else {
    const member = record.members.find((item) => item.id === change.memberId && !item.revoked);
    if (!member) throw new AppError(ErrorCode.NotFound, "TEAM_MEMBER_MISSING");
    if (change.kind === "role") {
      if (member.role === "owner") throw new AppError(ErrorCode.Forbidden, "TEAM_OWNER_FIXED");
      member.businessRole = change.role;
    } else {
      if (member.connectedAt !== change.connectedAt)
        throw new AppError(ErrorCode.Conflict, "TEAM_RUNNER_CHANGED");
      if (change.mount.active && change.mount.surface === "code")
        requireCapability(record, member.id, "runner");
      if (
        record.tasks.some((task) => task.assigneeId === member.id && task.status === "running") &&
        change.mount.active
      )
        throw new AppError(ErrorCode.Conflict, "TEAM_RUNNER_BUSY");
      member.mount = change.mount;
    }
  }
  const disabledConnections = new Set<string>();
  for (const member of record.members) {
    if (teamCanRunCode(record.room, member)) continue;
    for (const connection of member.connections ?? []) disabledConnections.add(connection.id);
    blockAssignedTasks(record.tasks, member.id, "TEAM_RUNNER_DISABLED");
    for (const task of record.tasks)
      if (task.assigneeId === member.id && task.status === "queued")
        task.executionRequestedAt = undefined;
  }
  cancelDiffReviews(record.messages, disabledConnections);
  return ++policy.revision;
}

export function appendOperationReceipt(
  record: { id: string; messages: TeamMessage[] },
  operation: TeamOperation,
  actorId: string,
  sourceId?: string,
  check?: TeamSurfaceCheck,
) {
  if (!sourceId) return;
  const { tool, status, id: operationId, preview } = operation;
  const receipt = appendTeamMessage(record, "system", actorId, `${tool} · ${status}`, {
    replyToId: sourceId,
  });
  receipt.operationReceipt = {
    operationId,
    tool,
    status,
    environment:
      preview.order?.environment ?? (tool === "record.image.update" ? "test" : undefined),
    restoration: !!preview.restoresOperationId,
    check: check?.result ? { surface: check.surface, matches: check.result.matches } : undefined,
  };
}

export function knowledgeAccess(
  access: (actor: TeamActor, owner: boolean) => Promise<{ record: RoomRecord }>,
) {
  return async (actor: TeamActor, action: "knowledge" | "plan" | "approve") => {
    if (actor.kind !== "human") throw new AppError(ErrorCode.Forbidden, "TEAM_HUMAN_REQUIRED");
    const { record } = await access(actor, action === "approve");
    if (action !== "approve") requireCapability(record, actor.memberId, action);
    return record;
  };
}
