import {
  AppError,
  ErrorCode,
  TeamChatRuleMinutes,
  teamChatReplyBudget,
  TeamChatWorkflowContentLimit,
  teamExecutionText,
  type TeamChatRule,
  type TeamInboxRule,
  type TeamMessage,
  type TeamMessageInput,
} from "@agentdesk/shared";
import type { TeamActor, RoomRecord } from "./team-room-record";

type Room = Pick<RoomRecord, "id" | "messages" | "members" | "chatRecipients">;
type Run = NonNullable<TeamMessage["ruleRun"]>;
type Root = TeamMessage & { rule: TeamChatRule; ruleRun: Run };

function closed(): never {
  throw new AppError(ErrorCode.Conflict, "TEAM_CHAT_STOPPED");
}
function invalid(): never {
  throw new AppError(ErrorCode.BadRequest, "TEAM_CHAT_INVALID_RULE");
}
function rootOf(room: Room, source: TeamMessage): Root {
  const root = source.rule ? source : room.messages.find((m) => m.id === source.ruleRootId);
  if (
    !root?.rule ||
    !root.ruleRun ||
    root.roomId !== room.id ||
    root.authorKind !== "human" ||
    source.roomId !== room.id
  )
    closed();
  return { ...root, rule: root.rule, ruleRun: root.ruleRun };
}
function liveIds(room: Room, now: number) {
  return new Set(
    room.members.flatMap((m) =>
      m.revoked
        ? []
        : (m.connections ?? []).filter((c) => Date.parse(c.expiresAt) > now).map((c) => c.id),
    ),
  );
}

function finish(room: Room, root: Root, reason: Run["reason"], by?: string) {
  const run = root.ruleRun;
  if (run.status !== "active") return;
  const now = new Date(Date.now()).toISOString();
  run.status =
    reason === "deadline"
      ? "expired"
      : reason === "provider_failed" || reason === "room_full"
        ? "failed"
        : reason
          ? "cancelled"
          : "completed";
  run.finishedAt = now;
  if (reason) run.reason = reason;
  if (by) run.cancelledBy = by;
  if (!reason) return;
  for (const m of room.messages) {
    if (m.id !== root.id && m.ruleRootId !== root.id) continue;
    for (const d of m.deliveries ?? []) {
      if (d.status === "queued" || d.status === "running") {
        d.status = "cancelled";
        d.updatedAt = now;
      }
    }
  }
}

export function reconcileRules(room: Room, limit: number, revokedId?: string) {
  const now = Date.now();
  let ids: Set<string> | undefined;
  for (const m of room.messages) {
    if (m.ruleRun?.status !== "active") continue;
    const root = rootOf(room, m);
    ids ??= liveIds(room, now);
    if (!(Date.parse(root.ruleRun.expiresAt) > now)) finish(room, root, "deadline");
    else if (
      !room.members.some((member) => !member.revoked && member.id === root.authorId) ||
      root.rule.participants.some((p) => p.connectionId === revokedId || !ids?.has(p.connectionId))
    )
      finish(room, root, "revoked");
    else if (room.messages.length >= limit) finish(room, root, "room_full");
  }
}

export function stopRule(
  room: Room,
  source: TeamMessage,
  connectionId: string,
  actor: TeamActor,
  owner: boolean,
) {
  if (!source.rule && !source.ruleRootId) return;
  const root = rootOf(room, source);
  if (actor.kind !== "human" || actor.deviceId || (!owner && actor.memberId !== root.authorId))
    throw new AppError(ErrorCode.Forbidden, "TEAM_CHAT_CONTROL_DENIED");
  if (!source.deliveries?.some((d) => d.connectionId === connectionId)) invalid();
  if (root.ruleRun.status === "cancelled") return false;
  if (root.ruleRun.status !== "active") closed();
  finish(room, root, "stopped", actor.memberId);
  return true;
}
export function failRule(room: Room, source: TeamMessage) {
  if (source.rule || source.ruleRootId) finish(room, rootOf(room, source), "provider_failed");
}

function sequential(rule: TeamChatRule) {
  return rule.mode === "pipeline" || rule.mode === "review" || rule.sequential;
}

// A second round is possible only for one adjacent peer review. No reply text can add a hop.
function next(rule: TeamChatRule, index: number, initial: boolean) {
  const participants = rule.participants;
  if (initial && rule.mode === "steward") return participants.slice(1).map((p) => p.connectionId);
  if (initial && rule.peerReview)
    return [participants[(index + 1) % participants.length]!.connectionId];
  if (sequential(rule) && participants[index + 1]) return [participants[index + 1]!.connectionId];
  return [];
}

function action(rule: TeamChatRule, index: number, initial: boolean): TeamInboxRule["action"] {
  if (rule.mode === "steward") return initial ? "plan" : "execute";
  if (rule.mode === "lead") return index === 0 ? "lead" : "supplement";
  if (!initial) return rule.mode === "review" || rule.peerReview ? "review" : "continue";
  return "answer";
}
function current(room: Room, source: TeamMessage, id: string) {
  const root = rootOf(room, source);
  const rule = root.rule;
  const index = rule.participants.findIndex((p) => p.connectionId === id);
  const initial = source.id === root.id;
  const delivery = source.deliveries?.find((d) => d.connectionId === id);
  if (
    root.ruleRun.status !== "active" ||
    !(Date.parse(root.ruleRun.expiresAt) > Date.now()) ||
    index < 0 ||
    !room.chatRecipients?.[source.id]?.includes(id) ||
    !delivery ||
    !["queued", "running"].includes(delivery.status)
  )
    closed();
  if (
    !initial &&
    rule.peerReview &&
    !root.deliveries?.some((d) => d.connectionId === id && d.status === "replied")
  )
    closed();
  return { root, rule, index, initial };
}

export function ruleEnvelope(room: Room, source: TeamMessage, id: string) {
  const { root, rule, index, initial } = current(room, source, id);
  const duty = rule.participants[index]?.duty;
  const assignment: TeamInboxRule = {
    mode: rule.mode,
    action: action(rule, index, initial),
    position: index + 1,
    total: rule.participants.length,
    ...(duty && { duty: teamExecutionText(duty) }),
  };
  return {
    rule: assignment,
    history: initial ? rule.history : 0,
    original: initial ? undefined : { content: teamExecutionText(root.content), truncated: false },
  };
}

export function planRule(
  room: Room,
  actor: TeamActor,
  input: TeamMessageInput,
  limit: number,
  parent?: TeamMessage,
) {
  if (!input.rule && !parent?.rule && !parent?.ruleRootId) return;
  if (
    input.workflowTemplate ||
    input.reviewConnectionId ||
    input.supersedesMessageId ||
    input.knowledgeMode ||
    input.mentionIds.length ||
    input.mentionConnectionIds?.length ||
    input.broadcastAgents ||
    input.content.length > TeamChatWorkflowContentLimit ||
    teamExecutionText(input.content) !== input.content
  )
    invalid();
  if (input.rule) {
    if (actor.kind !== "human" || actor.deviceId)
      throw new AppError(ErrorCode.Forbidden, "TEAM_CHAT_CONTROL_DENIED");
    if (input.replyToId) invalid();
    const rule = input.rule;
    if (room.messages.length + 1 + teamChatReplyBudget(rule) > limit) closed();
    const ids = liveIds(room, Date.now());
    if (
      rule.participants.some(
        (p) => !ids.has(p.connectionId) || (p.duty && teamExecutionText(p.duty) !== p.duty),
      ) ||
      (rule.mode === "all" && ids.size !== rule.participants.length)
    )
      invalid();
    const selected = rule.participants.map((p) => p.connectionId);
    return {
      targets: sequential(rule) || rule.mode === "steward" ? selected.slice(0, 1) : selected,
      commit(message: TeamMessage) {
        message.rule = rule;
        message.ruleRun = {
          status: "active",
          expiresAt: new Date(Date.now() + TeamChatRuleMinutes * 60000).toISOString(),
        };
      },
    };
  }
  if (!parent || actor.kind !== "agent" || !actor.connectionId) invalid();
  const { root, rule, index, initial } = current(room, parent, actor.connectionId);
  return {
    targets: next(rule, index, initial),
    commit(message: TeamMessage) {
      message.ruleRootId = root.id;
      const pending = room.messages.some(
        (m) =>
          (m.id === root.id || m.ruleRootId === root.id) &&
          m.deliveries?.some((d) => d.status === "queued" || d.status === "running"),
      );
      if (!pending) finish(room, root, undefined);
    },
  };
}
