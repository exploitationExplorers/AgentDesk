import {
  TeamChatProgressResult,
  type TeamReviewedDiff,
  TeamInboxPage,
  TeamInboxKnowledge,
  TeamMessage,
  teamExecutionText,
} from "@agentdesk/shared";
import { teamRequest, type TeamConnection } from "./client.js";

type ChatConnection = TeamConnection & { listenerId?: string };
export async function readMentions(
  connection: ChatConnection,
  after: number,
  pendingOnly: boolean,
  signal: AbortSignal,
  mode: "mcp" | "listen" = "mcp",
) {
  const { server, token, roomId, memberId, connectionId } = connection;
  const page = TeamInboxPage.parse(
    await teamRequest<unknown>(
      server,
      token,
      "/chat/inbox",
      {
        listenerId: connection.listenerId,
        after,
        pendingOnly,
        mode,
        roomId,
        memberId,
        connectionId,
      },
      signal,
    ),
  );
  if (
    page.roomId !== roomId ||
    page.memberId !== memberId ||
    (connectionId && page.connectionId !== connectionId)
  )
    throw new Error("CHAT_SCOPE");
  const messages = page.messages.map((message) => ({
    ...message,
    content: teamExecutionText(message.content, [token]),
    ...(message.knowledge && {
      knowledge: TeamInboxKnowledge.parse({
        mode: message.knowledge.mode,
        items: message.knowledge.items.map((item) => ({
          ...item,
          title: teamExecutionText(item.title, [token]),
          ...("excerpt" in item && { excerpt: teamExecutionText(item.excerpt, [token]) }),
        })),
      }),
    }),
    ...(message.workflow?.stage === "revise" && {
      workflow: {
        stage: "revise" as const,
        request: teamExecutionText(message.workflow.request, [token]),
        draft: teamExecutionText(message.workflow.draft, [token]),
      },
    }),
    ...(message.originalRequest && {
      originalRequest: {
        ...message.originalRequest,
        content: teamExecutionText(message.originalRequest.content, [token]),
      },
    }),
    ...(message.context?.length && {
      context: message.context.map((item) => ({
        ...item,
        content: teamExecutionText(item.content, [token]),
      })),
    }),
  }));
  return {
    messages,
    after: page.after,
    more: page.more,
    ...(mode === "listen" && page.supportsProgress ? { supportsProgress: true } : {}),
  };
}

export async function replyToMention(
  connection: ChatConnection,
  messageId: string,
  content: string,
  signal: AbortSignal,
  handoffConnectionId?: string,
  reviewedDiff?: TeamReviewedDiff,
) {
  const { server, token, roomId, memberId, connectionId } = connection;
  if (teamExecutionText(content, [token]) !== content) throw new Error("CHAT_CONTENT");
  const reply = TeamMessage.parse(
    await teamRequest<unknown>(
      server,
      token,
      "/chat/reply",
      {
        listenerId: connection.listenerId,
        roomId,
        memberId,
        connectionId,
        messageId,
        content,
        handoffConnectionId,
        reviewedDiff,
      },
      signal,
    ),
  );
  if (
    reply.roomId !== roomId ||
    reply.authorKind !== "agent" ||
    reply.authorId !== memberId ||
    (connectionId && reply.authorConnectionId !== connectionId) ||
    reply.replyToId !== messageId ||
    (reviewedDiff &&
      (reply.reviewedDiff?.attempt !== reviewedDiff.attempt ||
        reply.reviewedDiff.baseRevision !== reviewedDiff.baseRevision ||
        reply.reviewedDiff.revision !== reviewedDiff.revision ||
        reply.reviewedDiff.files !== reviewedDiff.files)) ||
    reply.content !== content
  )
    throw new Error("CHAT_RECEIPT");
  return { id: reply.id, seq: reply.seq, replyToId: messageId };
}

export async function reportChatProgress(
  connection: ChatConnection,
  messageId: string,
  failed: boolean,
  signal: AbortSignal,
) {
  const { server, token, roomId, memberId, connectionId } = connection;
  const result = await teamRequest<unknown>(
    server,
    token,
    "/chat/progress",
    { listenerId: connection.listenerId, roomId, memberId, connectionId, messageId, failed },
    signal,
  );
  return TeamChatProgressResult.parse(result).active;
}

// Stop polling before publishing. Otherwise a late heartbeat may see the completed delivery
// as inactive and abort a successful reply while its receipt is still in flight.
export function startChatHeartbeat(
  check: () => Promise<void>,
  onFailure: (error: unknown) => void,
  intervalMs: number,
) {
  let pending: Promise<void> | undefined;
  const timer = setInterval(() => {
    pending ??= check()
      .catch(onFailure)
      .finally(() => {
        pending = undefined;
      });
  }, intervalMs);
  return () => {
    clearInterval(timer);
    return pending;
  };
}
