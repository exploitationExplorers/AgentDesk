import {
  TeamAgentConnection,
  TeamChatControl,
  TeamConversationInput,
  TeamConversationResult,
  TeamMember,
  TeamInboxMessage,
  TeamMessage,
  TeamMessageInput,
  teamChatListening,
} from "@agentdesk/shared";
import { z } from "zod";
import {
  createTeamRequest,
  TeamClientError,
  type TeamFetch,
  type TeamConnection,
} from "./team-http";

const Listener = TeamAgentConnection.pick({
  id: true,
  name: true,
  connectedAt: true,
  expiresAt: true,
  listenerExpiresAt: true,
  chatMode: true,
  chatSeenAt: true,
});
const Participant = TeamMember.pick({
  id: true,
  name: true,
  roomId: true,
  revoked: true,
  mount: true,
}).extend({ connections: Listener.array().optional() });
const Line = TeamMessage.pick({
  id: true,
  roomId: true,
  authorKind: true,
  authorId: true,
  authorConnectionName: true,
  content: true,
  seq: true,
  createdAt: true,
  deliveries: true,
  taskId: true,
  replyToId: true,
}).strip();
export type ChatLine = z.infer<typeof Line>;

// Opt in only on the chat screen. A paired phone must never promote its
// task-only snapshot to a discussion or retain runner configuration.
export const TeamDiscussion = z
  .object({
    room: z.object({ id: z.string() }),
    members: Participant.array(),
    messages: Line.array(),
  })
  .refine(({ room, messages, members }) =>
    [...messages, ...members].every((item) => item.roomId === room.id),
  )
  .transform(({ members, messages }) => ({
    listeners: members
      .filter((member) => !member.revoked && member.mount?.active !== false)
      .flatMap((member) =>
        (member.connections ?? [])
          .filter((entry) => teamChatListening(entry))
          .map((entry) => ({ ...entry, owner: member.name })),
      ),
    messages: messages
      .filter((line) => line.authorKind !== "system" && !line.taskId)
      .sort((a, b) => b.seq - a.seq)
      .slice(0, 40),
  }));
export type TeamDiscussion = z.infer<typeof TeamDiscussion>;

// The group can store longer posts, but listeners would silently receive only a prefix.
export function fitsAgentInbox(text: string) {
  return TeamInboxMessage.shape.content.safeParse(text.trim()).success;
}

export type ChatDraft = { requestId: string; content: string; targetId?: string };
export function prepareChatDraft(
  previous: ChatDraft | undefined,
  text: string,
  targetId: string | undefined,
  newId: () => string,
): ChatDraft {
  const content = text.trim();
  if (previous && previous.content === content && previous.targetId === targetId) return previous;
  return { requestId: newId(), content, targetId };
}

function session(connection: TeamConnection, signal: AbortSignal) {
  if (connection.deviceId || !connection.token || signal.aborted)
    throw new TeamClientError("unavailable");
  return { token: connection.token, signal };
}

export function createTeamCollaboration(fetchTeam: TeamFetch) {
  const request = createTeamRequest(fetchTeam);
  return {
    async ask(
      connection: TeamConnection,
      question: string,
      history: TeamConversationInput["history"],
      signal: AbortSignal,
    ) {
      const options = session(connection, signal);
      const body = TeamConversationInput.parse({
        question,
        history: history.slice(-4).map((turn) => ({
          question: turn.question.slice(0, 1200),
          answer: turn.answer?.slice(0, 1600),
        })),
      });
      const result = await request(connection.origin, "/conversation", TeamConversationResult, {
        ...options,
        body,
        forbiddenMeansUnavailable: true,
      });
      if (
        signal.aborted ||
        result.references?.length ||
        result.handoffs?.length ||
        result.memoryReceipt
      )
        throw new TeamClientError("unavailable");
      return result.reply;
    },
    async send(connection: TeamConnection, draft: ChatDraft, signal: AbortSignal) {
      const options = session(connection, signal);
      const { requestId, content, targetId } = draft;
      if (targetId && !fitsAgentInbox(content)) throw new TeamClientError("unavailable");
      const body = TeamMessageInput.parse({
        requestId,
        content,
        ...(targetId !== undefined && { mentionConnectionIds: [targetId] }),
      });
      const receipt = await request(connection.origin, "/messages", TeamMessage, {
        ...options,
        body,
      });
      if (
        signal.aborted ||
        receipt.roomId !== connection.roomId ||
        receipt.authorId !== connection.memberId ||
        receipt.authorKind !== "human" ||
        receipt.content !== body.content ||
        receipt.taskId ||
        receipt.replyToId ||
        receipt.broadcastAgents ||
        receipt.mentionIds.length ||
        receipt.reviewConnectionId ||
        receipt.workflow ||
        receipt.rule ||
        (targetId
          ? receipt.mentionConnectionIds?.length !== 1 ||
            receipt.mentionConnectionIds[0] !== targetId ||
            receipt.deliveries?.length !== 1 ||
            receipt.deliveries[0]?.connectionId !== targetId
          : receipt.mentionConnectionIds?.length || receipt.deliveries?.length)
      )
        throw new TeamClientError("unavailable");
      return receipt.id;
    },
    async stop(
      connection: TeamConnection,
      line: ChatLine,
      connectionId: string,
      signal: AbortSignal,
    ) {
      const options = session(connection, signal);
      if (
        line.roomId !== connection.roomId ||
        line.authorKind !== "human" ||
        line.authorId !== connection.memberId ||
        !line.deliveries?.some(
          (item) =>
            item.connectionId === connectionId &&
            (item.status === "queued" || item.status === "running"),
        )
      )
        throw new TeamClientError("unavailable");
      const body = TeamChatControl.parse({ messageId: line.id, connectionId });
      await request(connection.origin, "/chat/cancel", z.object({ ok: z.literal(true) }), {
        ...options,
        body,
        forbiddenMeansUnavailable: true,
      });
    },
  };
}
