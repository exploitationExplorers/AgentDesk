import { isDeepStrictEqual } from "node:util";
import { TeamDiffReviewContext, TeamDiffReviewRequest, TeamRepository } from "@agentdesk/shared";
import { cliTranslation } from "../i18n/i18n.js";
import { question } from "../terminal.js";
import { localChatAdapter } from "./chat-adapter.js";
import { replyToMention, reportChatProgress, startChatHeartbeat } from "./chat-inbox.js";
import { TeamRequestError, teamRequest, type TeamConnection } from "./client.js";
import { readReviewPatch, safeReviewText } from "./review-checkout.js";

async function confirm(text: string, signal: AbortSignal) {
  const { catalog } = cliTranslation("team-command");
  process.stderr.write(`${text}\n`);
  return (await question(catalog.diffConfirm, { signal })) === "yes";
}

export async function reviewTeamDiff(
  connection: TeamConnection,
  messageId: string,
  preset: string,
  directory: string,
  approve = confirm,
) {
  const { catalog, translate } = cliTranslation("team-command");
  const { roomId, memberId, connectionId, server, token } = connection;
  const scope = TeamDiffReviewRequest.safeParse({ roomId, memberId, connectionId, messageId });
  if (!scope.success || !["codex-local", "codex", "antigravity"].includes(preset))
    throw new Error(catalog.diffInvalid);
  const controller = new AbortController();
  const stop = () => controller.abort();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(600000)]);
  const load = async (start?: true) => {
    const raw = await teamRequest<unknown>(
      server,
      token,
      "/chat/review-diff",
      { ...scope.data, start },
      signal,
    );
    const context = TeamDiffReviewContext.safeParse(raw);
    if (
      !context.success ||
      !TeamRepository.safeParse(context.data.repository).success ||
      context.data.roomId !== roomId ||
      context.data.memberId !== memberId ||
      context.data.connectionId !== connectionId ||
      context.data.messageId !== messageId ||
      !safeReviewText(context.data.content, token)
    )
      throw new Error(catalog.diffInvalid);
    return context.data;
  };
  const active = async () => {
    if (!(await reportChatProgress(connection, messageId, false, signal)))
      throw new Error(catalog.diffStopped);
  };
  let started = false;
  let stopHeartbeat: ReturnType<typeof startChatHeartbeat> | undefined;
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const context = await load();
    const { attempt, baseRevision, revision, repository, content } = context;
    const { patch, files } = await readReviewPatch(directory, context, token, signal);
    const input = JSON.stringify({ request: content, baseRevision, revision, files, patch });
    if (
      !(await approve(
        translate("diffPreview", {
          repository,
          preset,
          baseRevision,
          revision,
          files,
          content,
          patch,
        }),
        signal,
      ))
    )
      throw new Error(catalog.diffStopped);
    const adapter = localChatAdapter(undefined, preset);
    if (!adapter.review) throw new Error(catalog.diffInvalid);
    await adapter.prepare(signal);
    const current = await load(true);
    started = true;
    if (!isDeepStrictEqual(current, context)) throw new Error(catalog.diffStopped);
    stopHeartbeat = startChatHeartbeat(active, stop, 2000);
    const answer = await adapter.review(input, signal);
    if (!safeReviewText(answer, token)) throw new Error(catalog.diffBlocked);
    if (!(await approve(translate("diffPublish", { server, roomId, revision, answer }), signal)))
      throw new Error(catalog.diffStopped);
    await stopHeartbeat();
    signal.throwIfAborted();
    await active();
    const send = () =>
      replyToMention(connection, messageId, answer, signal, undefined, {
        attempt,
        baseRevision,
        revision,
        files,
      });
    try {
      await send();
    } catch (error) {
      if (signal.aborted || (error instanceof TeamRequestError && error.status < 500)) throw error;
      await send();
    }
    started = false;
    console.info(catalog.diffSent);
  } catch (error) {
    if (started)
      await reportChatProgress(connection, messageId, true, AbortSignal.timeout(3000)).catch(
        () => undefined,
      );
    if (signal.aborted) throw new Error(catalog.diffStopped);
    throw error;
  } finally {
    void stopHeartbeat?.();
    controller.abort();
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
