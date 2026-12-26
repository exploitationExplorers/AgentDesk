import { TeamInboxRule } from "./team-chat-rule";
import { TeamReviewedDiff } from "./team-diff-review";
import { TeamInboxWorkflow } from "./team-chat-workflow";
import { TeamInboxKnowledge } from "./team-chat-knowledge";
import { z } from "zod";

const Id = z.string().min(1).max(128);
const Text = z.string().trim().min(1);
export const TeamWorkerCapabilities = z.strictObject({
  runnerVersion: Text.max(40),
  protocolVersion: z.number().int().min(1).max(10).default(1),
  executorKind: z.enum(["codex", "claude", "gemini", "cursor", "custom"]),
  tools: z.array(Text.max(40)).max(20).default([]),
  shareExecution: z.boolean().default(false),
});
export type TeamWorkerCapabilities = z.infer<typeof TeamWorkerCapabilities>;
export const TeamWorkerFields = {
  workerSeenAt: z.string().optional(),
  workerRepositorySeenAt: z.record(Id, z.iso.datetime()).optional(),
  workerRepositoryCapabilities: z.record(Id, TeamWorkerCapabilities).optional(),
  workerCapabilities: TeamWorkerCapabilities.optional(),
};
export const TeamAgentConnection = z.object({
  id: z.uuid(),
  name: Text.max(80),
  connectedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  listenerExpiresAt: z.iso.datetime().optional(),
  chatSeenAt: z.iso.datetime().optional(),
  chatMode: z.enum(["mcp", "listen"]).optional(),
  ...TeamWorkerFields,
});
export type TeamAgentConnection = z.infer<typeof TeamAgentConnection>;
export const TeamPairOptions = z.strictObject({ replaceConnectionId: z.uuid().optional() });
const InboxScope = { roomId: Id, memberId: Id, connectionId: z.uuid().optional() };
export const TeamChatListenerInput = z.discriminatedUnion("action", [
  z.strictObject({ ...InboxScope, connectionId: z.uuid(), action: z.literal("start") }),
  z.strictObject({
    ...InboxScope,
    connectionId: z.uuid(),
    action: z.literal("resume"),
    listenerId: z.uuid(),
    requestId: z.uuid(),
    after: z.int().nonnegative(),
  }),
  z.strictObject({
    ...InboxScope,
    connectionId: z.uuid(),
    action: z.literal("stop"),
    listenerId: z.uuid(),
  }),
]);
export type TeamChatListenerInput = z.infer<typeof TeamChatListenerInput>;
export const TeamChatListenerResult = z.strictObject({ listenerId: z.uuid() });
export const TeamChatListenerExpired = z.object({
  error: z.object({ code: z.literal("CONFLICT"), message: z.literal("TEAM_LISTENER_EXPIRED") }),
});

export function teamChatListening(connection: TeamAgentConnection, now = Date.now()) {
  return (
    connection.chatMode === "listen" &&
    !!connection.chatSeenAt &&
    !!connection.listenerExpiresAt &&
    Date.parse(connection.listenerExpiresAt) > now &&
    Date.parse(connection.expiresAt) > now
  );
}

// An opted-in listener acknowledges a reservation by advancing its inbox cursor.
export const TeamChatCursorHeader = "X-AgentDesk-Chat-Cursor";
export const TeamInboxInput = z.strictObject({
  ...InboxScope,
  listenerId: z.uuid().optional(),
  after: z.int().nonnegative().default(0),
  pendingOnly: z.boolean().default(true),
  mode: z.enum(["mcp", "listen"]).default("mcp"),
});
export const TeamInboxContextItem = z.object({
  seq: z.int().positive(),
  authorKind: z.enum(["agent", "human"]),
  authorLabel: z.string().min(1).max(120),
  content: z.string().max(1000),
});
export type TeamInboxContextItem = z.infer<typeof TeamInboxContextItem>;
export const TeamInboxMessage = z.object({
  rule: TeamInboxRule.optional(),
  knowledge: TeamInboxKnowledge.optional(),
  workflow: TeamInboxWorkflow.optional(),
  id: z.uuid(),
  seq: z.int().positive(),
  content: z.string().max(4000),
  authorKind: z.enum(["agent", "human"]),
  replyToId: Id.optional(),
  supersedesMessageId: z.uuid().optional(),
  createdAt: z.iso.datetime(),
  originalRequest: z.object({ content: z.string().max(4000), truncated: z.boolean() }).optional(),
  context: TeamInboxContextItem.array().max(6).optional(),
  answered: z.boolean(),
  truncated: z.boolean(),
});
export type TeamInboxMessage = z.infer<typeof TeamInboxMessage>;
export const TeamInboxPage = z.object({
  roomId: Id,
  memberId: Id,
  connectionId: z.uuid(),
  messages: TeamInboxMessage.array().max(10),
  supportsProgress: z.literal(true).optional(),
  cursorAccepted: z.literal(true).optional(),
  after: z.int().nonnegative(),
  more: z.boolean(),
});
export const TeamInboxReply = z.strictObject({
  handoffConnectionId: z.uuid().optional(),
  messageId: z.uuid(),
  content: Text.max(4000),
});
export const TeamInboxReplyInput = TeamInboxReply.extend({
  ...InboxScope,
  listenerId: z.uuid().optional(),
  reviewedDiff: TeamReviewedDiff.optional(),
});

export const TeamChatDelivery = z.object({
  connectionId: z.uuid(),
  name: z.string().min(1).max(80),
  status: z.enum(["queued", "running", "replied", "cancelled", "failed"]),
  supersededByMessageId: z.uuid().optional(),
  updatedAt: z.iso.datetime(),
});
export type TeamChatDelivery = z.infer<typeof TeamChatDelivery>;
export const TeamChatReplyConflict = z.object({
  error: z.object({
    code: z.literal("CONFLICT"),
    message: z.enum([
      "TEAM_CHAT_STOPPED",
      "TEAM_CHAT_SUPERSEDED",
      "TEAM_CHAT_WORKFLOW_CLOSED",
      "TEAM_CHAT_KNOWLEDGE_CLOSED",
    ]),
  }),
});
export type TeamChatReplyConflict = z.infer<typeof TeamChatReplyConflict>;
export const TeamChatControl = z.strictObject({
  messageId: z.uuid(),
  connectionId: z.uuid(),
});
export const TeamChatProgress = z.strictObject({
  ...InboxScope,
  listenerId: z.uuid().optional(),
  messageId: z.uuid(),
  failed: z.boolean().default(false),
});
export const TeamChatProgressResult = z.object({ active: z.boolean() });
