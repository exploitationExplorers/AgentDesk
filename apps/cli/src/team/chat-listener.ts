import { once as nextEvent } from "node:events";
import {
  TeamChatListenerResult,
  TeamLocalListenerStart,
  type TeamChatTimeouts,
} from "@agentdesk/shared";
import { setTimeout as delay } from "node:timers/promises";
import { cliTranslation } from "../i18n/i18n.js";
import { teamRequest, TeamRequestError, type TeamConnection } from "./client.js";
import { listenerFailure, reportListener } from "./chat-diagnostics.js";
import { createChatWakeup } from "./chat-events.js";
import {
  readMentions,
  replyToMention,
  reportChatProgress,
  startChatHeartbeat,
} from "./chat-inbox.js";
import { localChatAdapter, type TeamChatAdapter } from "./chat-adapter.js";

const LIVE_RECONCILE_MS = 15_000;
const FALLBACK_POLL_MS = 3_000;

const permanent = (error: unknown) =>
  error instanceof TeamRequestError && [400, 401, 403, 404, 409].includes(error.status);

async function dispatch(
  connection: TeamConnection,
  adapter: TeamChatAdapter,
  signal: AbortSignal,
  timeouts?: TeamChatTimeouts,
) {
  const page = await readMentions(connection, 0, true, signal, "listen");
  const [message] = page.messages;
  if (!message) return false;
  let stopped = false;
  let heartbeatError: unknown;
  const controller = new AbortController();
  const active = AbortSignal.any([signal, controller.signal]);
  const stopHeartbeat = startChatHeartbeat(
    async () => {
      // Legacy servers only support presence updates via an empty inbox read.
      if (!page.supportsProgress) {
        await readMentions(connection, Number.MAX_SAFE_INTEGER, true, active, "listen");
      } else if (!(await reportChatProgress(connection, message.id, false, active))) {
        stopped = true;
        controller.abort();
      }
    },
    (error) => {
      heartbeatError = error;
      controller.abort();
    },
    page.supportsProgress ? 2000 : 6000,
  );
  try {
    if (
      message.truncated ||
      !message.content ||
      message.originalRequest?.truncated ||
      message.originalRequest?.content === ""
    )
      throw new Error("CHAT_INCOMPLETE");
    const content = await adapter.respond(message, active, timeouts);
    await stopHeartbeat();
    active.throwIfAborted();
    const handoff =
      message.authorKind === "human" && !message.workflow && !message.knowledge
        ? adapter.handoffConnectionId
        : undefined;
    try {
      await replyToMention(connection, message.id, content, active, handoff);
    } catch (error) {
      if (permanent(error)) throw error;
      // Retry the receipt, not the provider invocation.
      await delay(1000, undefined, { signal: active });
      await replyToMention(connection, message.id, content, active, handoff);
    }
    console.info(cliTranslation("team-command").translate("chatSent", { seq: message.seq }));
    return true;
  } catch (error) {
    // The replacement may already be queued even when the SSE notification was lost.
    if (stopped) return true;
    if (error instanceof TeamRequestError && error.replyConflict) {
      // Approval may change between the last heartbeat and posting the receipt.
      if (error.replyConflict === "TEAM_CHAT_KNOWLEDGE_CLOSED" && page.supportsProgress)
        await reportChatProgress(connection, message.id, true, AbortSignal.timeout(1200)).catch(
          () => undefined,
        );
      return true;
    }
    if (permanent(heartbeatError)) throw heartbeatError;
    if (page.supportsProgress) {
      await reportChatProgress(connection, message.id, true, AbortSignal.timeout(1200)).catch(
        () => undefined,
      );
    }
    throw error;
  } finally {
    void stopHeartbeat();
    controller.abort();
  }
}

export async function listenTeamChat(
  connection: TeamConnection,
  path: string | undefined,
  once: boolean,
  preset?: string,
  prepared?: TeamChatAdapter,
) {
  const { catalog } = cliTranslation("team-command");
  const managed = process.env.AGENTDESK_MANAGED_LISTENER === "1";
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  if (managed) process.once("disconnect", stop);
  let listenerId: string | undefined;
  const lifecycle = async (action: "start" | "stop", signal: AbortSignal) => {
    const { roomId, memberId, connectionId, server, token } = connection;
    const response = await teamRequest<unknown>(
      server,
      token,
      "/chat/listener",
      { roomId, memberId, connectionId, action, listenerId },
      signal,
    );
    return TeamChatListenerResult.parse(response).listenerId;
  };
  let revoked: TeamRequestError | undefined;
  let interval = FALLBACK_POLL_MS;
  let wakeup: ReturnType<typeof createChatWakeup> | undefined;
  try {
    if (managed && (!process.connected || !connection.connectionId))
      throw new Error("CHAT_MANAGED_IPC");
    const adapter = prepared ?? localChatAdapter(path, preset);
    if (adapter.handoffConnectionId && adapter.handoffConnectionId === connection.connectionId)
      throw new Error(catalog.chatConfig);
    await adapter.prepare(shutdown.signal);
    if (!once && connection.connectionId) {
      try {
        listenerId = await lifecycle("start", shutdown.signal);
      } catch (error) {
        if (managed || !(error instanceof TeamRequestError && error.status === 404)) throw error;
      }
    }
    const scoped = { ...connection, listenerId };
    let timeouts: TeamChatTimeouts | undefined;
    if (managed && connection.connectionId) {
      shutdown.signal.throwIfAborted();
      // Wait for the parent to commit local metadata before claiming any work.
      const start = nextEvent(process, "message", {
        signal: AbortSignal.any([shutdown.signal, AbortSignal.timeout(10000)]),
      });
      reportListener({ type: "ready", connectionId: connection.connectionId });
      const [raw] = await start;
      const confirmed = TeamLocalListenerStart.parse(raw);
      if (confirmed.connectionId !== connection.connectionId) throw new Error("CHAT_SCOPE");
      timeouts = confirmed.timeouts;
    } else console.info(catalog.chatListening);
    if (!once)
      wakeup = createChatWakeup(connection, shutdown.signal, {
        onRevoked(error) {
          revoked = error;
          stop();
        },
      });
    while (!shutdown.signal.aborted) {
      let handled = false;
      try {
        handled = await dispatch(scoped, adapter, shutdown.signal, timeouts);
        interval = FALLBACK_POLL_MS;
      } catch (error) {
        if (shutdown.signal.aborted) break;
        if (permanent(error)) throw error;
        if (once) throw new Error(catalog.chatFailed);
        console.error(catalog.chatFailed);
        await adapter.prepare(shutdown.signal);
        interval = Math.min(interval * 2, 30_000);
        await delay(interval, undefined, { signal: shutdown.signal });
        continue;
      }
      if (once) return;
      if (handled) {
        await delay(100, undefined, { signal: shutdown.signal });
      } else {
        await wakeup?.waitNext(wakeup.isLive() ? LIVE_RECONCILE_MS : FALLBACK_POLL_MS);
      }
    }
  } catch (error) {
    if (!shutdown.signal.aborted) {
      if (managed) reportListener({ type: "error", errorCode: listenerFailure(error) });
      throw error;
    }
  } finally {
    wakeup?.stop();
    if (listenerId) await lifecycle("stop", AbortSignal.timeout(800)).catch(() => undefined);
    if (managed) process.off("disconnect", stop);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
  if (revoked) {
    if (managed) reportListener({ type: "error", errorCode: "revoked" });
    throw revoked;
  }
}
