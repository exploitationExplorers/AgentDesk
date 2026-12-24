import { setTimeout as delay } from "node:timers/promises";
import { cliTranslation } from "../i18n/i18n.js";
import { TeamRequestError, type TeamConnection } from "./client.js";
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
  error instanceof TeamRequestError && [400, 401, 403, 404].includes(error.status);

async function dispatch(connection: TeamConnection, adapter: TeamChatAdapter, signal: AbortSignal) {
  const page = await readMentions(connection, 0, true, signal, "listen");
  const [message] = page.messages;
  if (!message) return false;
  let stopped = false;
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
    () => controller.abort(),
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
    const content = await adapter.respond(message, active);
    await stopHeartbeat();
    active.throwIfAborted();
    const handoff = message.authorKind === "human" ? adapter.handoffConnectionId : undefined;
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
    if (stopped) return false;
    if (page.supportsProgress && !signal.aborted) {
      await reportChatProgress(
        connection,
        message.id,
        true,
        AbortSignal.any([signal, AbortSignal.timeout(3000)]),
      ).catch(() => undefined);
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
) {
  const { catalog } = cliTranslation("team-command");
  const adapter = localChatAdapter(path, preset);
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  let interval = FALLBACK_POLL_MS;
  let wakeup: ReturnType<typeof createChatWakeup> | undefined;
  try {
    if (adapter.handoffConnectionId && adapter.handoffConnectionId === connection.connectionId)
      throw new Error(catalog.chatConfig);
    await adapter.prepare(shutdown.signal);
    console.info(catalog.chatListening);
    if (!once) wakeup = createChatWakeup(connection, shutdown.signal);
    while (!shutdown.signal.aborted) {
      let replied = false;
      try {
        replied = await dispatch(connection, adapter, shutdown.signal);
        interval = FALLBACK_POLL_MS;
      } catch (error) {
        if (shutdown.signal.aborted) return;
        if (permanent(error)) throw error;
        if (once) throw new Error(catalog.chatFailed);
        console.error(catalog.chatFailed);
        await adapter.prepare(shutdown.signal);
        interval = Math.min(interval * 2, 30_000);
        await delay(interval, undefined, { signal: shutdown.signal });
        continue;
      }
      if (once) return;
      if (replied) {
        await delay(100, undefined, { signal: shutdown.signal });
      } else {
        await wakeup?.waitNext(wakeup.isLive() ? LIVE_RECONCILE_MS : FALLBACK_POLL_MS);
      }
    }
  } catch (error) {
    if (!shutdown.signal.aborted) throw error;
  } finally {
    wakeup?.stop();
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
