import {
  AppError,
  ErrorCode,
  TeamChatWorkflowStages,
  TeamChatWorkflowMinutes,
  TeamChatWorkflowContentLimit,
  teamExecutionText,
  type TeamChatWorkflow,
  type TeamChatWorkflowStep,
  type TeamMessage,
  type TeamMessageInput,
  type TeamMember,
  type TeamChatControl,
  type TeamInboxMessage,
} from "@agentdesk/shared";
import { reconcileRules } from "./team-chat-rule";
import type { RoomRecord, TeamActor } from "./team-room-record";
import type { z } from "zod";

type Room = Pick<RoomRecord, "id" | "members" | "messages" | "chatRecipients">;
export const discussionLimit = 2000;

function rootOf(record: Room, source: TeamMessage) {
  return source.workflow
    ? source
    : source.workflowId
      ? record.messages.find((m) => m.id === source.workflowId)
      : undefined;
}

function closed(): never {
  throw new AppError(ErrorCode.Conflict, "TEAM_CHAT_WORKFLOW_CLOSED");
}

function finish(
  record: Room,
  workflow: TeamChatWorkflow,
  reason: NonNullable<TeamChatWorkflow["reason"]>,
  by?: string,
) {
  if (workflow.status !== "active") return;
  const now = new Date(Date.now()).toISOString();
  const step = workflow.steps.at(-1)!;
  const source = record.messages.find((m) => m.id === step.sourceMessageId);
  const delivery = source?.deliveries?.find((d) => d.connectionId === step.connectionId);
  workflow.status =
    reason === "deadline"
      ? "expired"
      : reason === "provider_failed" || reason === "room_full"
        ? "failed"
        : "cancelled";
  workflow.reason = reason;
  workflow.finishedAt = now;
  if (by) workflow.cancelledBy = by;
  step.finishedAt = now;
  if (delivery && (delivery.status === "queued" || delivery.status === "running")) {
    delivery.status = workflow.status === "failed" ? "failed" : "cancelled";
    delivery.updatedAt = now;
  }
}

// Reconcile leases on room access, including after a restart with no in-memory timers.
export function reconcileWorkflows(record: Room, revokedId?: string) {
  reconcileRules(record, discussionLimit, revokedId);
  const now = Date.now();
  for (const root of record.messages) {
    const run = root.workflow;
    if (!run || run.status !== "active") continue;
    const ids = [root.mentionConnectionIds?.[0], root.reviewConnectionId];
    if (!(Date.parse(run.expiresAt) > now)) finish(record, run, "deadline");
    else if (
      (revokedId && ids.includes(revokedId)) ||
      !record.members.some((m) => m.id === root.authorId && !m.revoked) ||
      ids.some(
        (id) =>
          !record.members.some(
            (m) =>
              !m.revoked &&
              m.connections?.some((c) => c.id === id && Date.parse(c.expiresAt) > now),
          ),
      )
    )
      finish(record, run, "revoked");
    else if (record.messages.length >= discussionLimit) finish(record, run, "room_full");
  }
}

export function cancelWorkflow(
  record: Room,
  actor: TeamActor,
  member: TeamMember,
  source: TeamMessage,
  input: z.infer<typeof TeamChatControl>,
) {
  const root = rootOf(record, source);
  const run = root?.workflow;
  if (!root || !run) return;
  if (
    actor.kind !== "human" ||
    actor.deviceId ||
    (member.role !== "owner" && member.id !== root.authorId)
  )
    throw new AppError(ErrorCode.Forbidden, "TEAM_CHAT_CONTROL_DENIED");
  // Stopping the root always stops the current stage, even across a concurrent handoff.
  const step = source === root ? run.steps[0] : run.steps.at(-1);
  if (step?.sourceMessageId !== source.id || step.connectionId !== input.connectionId) closed();
  if (run.status === "cancelled") return false;
  if (run.status !== "active") closed();
  finish(record, run, "stopped", actor.memberId);
  return true;
}

export function failWorkflow(record: Room, source: TeamMessage) {
  const run = rootOf(record, source)?.workflow;
  if (run?.steps.at(-1)?.sourceMessageId === source.id) finish(record, run, "provider_failed");
}

function activeStep(record: Room, source: TeamMessage, connectionId: string) {
  const root = rootOf(record, source);
  const run = root?.workflow;
  const step = run?.steps.at(-1);
  const delivery = source.deliveries?.find((d) => d.connectionId === connectionId);
  if (
    !root ||
    !run ||
    !step ||
    run.status !== "active" ||
    !(Date.parse(run.expiresAt) > Date.now()) ||
    root.authorKind !== "human" ||
    root.workflowTemplate !== "draft-review-revise" ||
    (step.stage === "review" ? root.reviewConnectionId : root.mentionConnectionIds?.[0]) !==
      connectionId ||
    root.roomId !== record.id ||
    source.roomId !== record.id ||
    step.sourceMessageId !== source.id ||
    step.connectionId !== connectionId ||
    step.stage !== TeamChatWorkflowStages[run.steps.length - 1] ||
    (step.stage === "draft"
      ? source !== root
      : source.workflowId !== root.id ||
        source.workflowStage !== run.steps.at(-2)?.stage ||
        source.id !== run.steps.at(-2)?.replyMessageId ||
        source.authorConnectionId !== run.steps.at(-2)?.connectionId ||
        source.replyToId !== run.steps.at(-2)?.sourceMessageId) ||
    !record.chatRecipients?.[source.id]?.includes(connectionId) ||
    (delivery?.status !== "queued" && delivery?.status !== "running")
  )
    closed();
  return { root, run, step };
}

function queued(
  source: TeamMessage,
  connectionId: string,
  stage: TeamChatWorkflowStep["stage"],
): TeamChatWorkflowStep {
  return { stage, connectionId, sourceMessageId: source.id, queuedAt: source.createdAt };
}

// Only this transition may route an agent reply back to another agent.
export function planWorkflow(
  record: Room,
  actor: TeamActor,
  input: TeamMessageInput,
  parent?: TeamMessage,
) {
  if (input.workflowTemplate) {
    const primary = input.mentionConnectionIds?.[0];
    if (actor.kind !== "human" || actor.deviceId)
      throw new AppError(ErrorCode.Forbidden, "TEAM_CHAT_CONTROL_DENIED");
    if (
      !primary ||
      input.mentionConnectionIds?.length !== 1 ||
      !input.reviewConnectionId ||
      primary === input.reviewConnectionId ||
      input.broadcastAgents ||
      input.mentionIds.length ||
      input.replyToId ||
      input.supersedesMessageId ||
      input.content.length > TeamChatWorkflowContentLimit ||
      teamExecutionText(input.content) !== input.content
    )
      throw new AppError(ErrorCode.BadRequest, "TEAM_CHAT_INVALID_WORKFLOW");
    if (record.messages.length + 1 + TeamChatWorkflowStages.length > discussionLimit) closed();
    return {
      targets: undefined,
      commit(message: TeamMessage) {
        message.workflowTemplate = input.workflowTemplate;
        message.workflow = {
          status: "active",
          expiresAt: new Date(
            Date.parse(message.createdAt) + TeamChatWorkflowMinutes * 60000,
          ).toISOString(),
          steps: [queued(message, primary, "draft")],
        };
      },
    };
  }
  if (!parent?.workflow && !parent?.workflowId) return;
  if (
    !actor.connectionId ||
    input.reviewConnectionId ||
    input.mentionIds.length ||
    input.mentionConnectionIds?.length ||
    input.broadcastAgents ||
    input.supersedesMessageId ||
    input.content.length > TeamChatWorkflowContentLimit ||
    teamExecutionText(input.content) !== input.content
  )
    throw new AppError(ErrorCode.BadRequest, "TEAM_CHAT_INVALID_WORKFLOW");
  const { root, run, step } = activeStep(record, parent, actor.connectionId);
  const next = TeamChatWorkflowStages[run.steps.length];
  const target = next === "review" ? root.reviewConnectionId : root.mentionConnectionIds?.[0];
  if (next && (!target || target === actor.connectionId)) closed();
  return {
    targets: next ? [target!] : [],
    commit(message: TeamMessage) {
      message.workflowId = root.id;
      message.workflowStage = step.stage;
      step.replyMessageId = message.id;
      step.finishedAt = message.createdAt;
      if (next) run.steps.push(queued(message, target!, next));
      else {
        run.status = "completed";
        run.finishedAt = message.createdAt;
      }
    },
  };
}

export function workflowEnvelope(
  record: Room,
  source: TeamMessage,
  id: string,
  claim: boolean,
): TeamInboxMessage["workflow"] {
  const { root, run, step } = activeStep(record, source, id);
  if (claim) step.startedAt = new Date().toISOString();
  if (step.stage !== "revise") return { stage: step.stage };
  const draft = record.messages.find((m) => m.id === run.steps[0]?.replyMessageId);
  if (
    !draft ||
    draft.authorConnectionId !== id ||
    draft.workflowId !== root.id ||
    draft.roomId !== record.id ||
    draft.id !== source.replyToId ||
    source.authorConnectionId !== root.reviewConnectionId
  )
    closed();
  return {
    stage: "revise",
    request: teamExecutionText(root.content),
    draft: teamExecutionText(draft.content),
  };
}
