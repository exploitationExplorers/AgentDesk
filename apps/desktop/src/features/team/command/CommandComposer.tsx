import { RouteReceipt } from "./RouteReceipt";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { ArrowUp, LoaderCircle, MessageCircle, Square } from "lucide-react";
import {
  TeamConversationResult,
  TeamMemoryRecallInput,
  TeamMessage,
  TeamMessageContentLimit,
  type ProjectKnowledgeInput,
  type TeamConversationInput,
} from "@agentdesk/shared";
import { Button } from "@agentdesk/ui";
import { http } from "../../../lib/http";
import { isTeamHost, teamRequest, TeamHttpError } from "../team-api";
import type { TeamProjectView } from "../TeamProjectTabs";

interface ConversationTurn extends TeamConversationResult {
  id: string;
  question: string;
}

interface ComposerProps {
  token: string;
  roomId: string;
  prepareKnowledge?: (draft: ProjectKnowledgeInput) => void;
  canAsk: boolean;
  navigate: (view: TeamProjectView) => void;
  showOperations: () => void;
  onPosted: (id: string, plan?: { includeKnowledge: boolean }) => void;
}

async function askAssistant(token: string, input: TeamConversationInput, signal: AbortSignal) {
  const response = isTeamHost()
    ? await teamRequest<unknown>("/conversation", token, input, signal)
    : await http.post<unknown>("/team/conversation", { teamToken: token, input }, { signal });
  signal.throwIfAborted();
  return TeamConversationResult.parse(response);
}

export function CommandComposer({
  token,
  roomId,
  prepareKnowledge,
  canAsk,
  navigate,
  showOperations,
  onPosted,
}: ComposerProps) {
  const { t } = useTranslation("team");
  const [draft, setDraft] = useState("");
  const [includeKnowledge, setIncludeKnowledge] = useState(false);
  const [handoffEnvironment, setHandoffEnvironment] =
    useState<TeamConversationInput["handoffEnvironment"]>();
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const controller = useRef<AbortController | undefined>(undefined);
  const pendingPost = useRef<{ content: string; requestId: string } | undefined>(undefined);
  const transcript = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!turns.length || !transcript.current) return;
    transcript.current.scrollTop = transcript.current.scrollHeight;
    field.current?.focus({ preventScroll: true });
    field.current?.form?.scrollIntoView({ block: "nearest" });
  }, [turns]);

  const ask = useMutation({
    retry: false,
    gcTime: 0,
    mutationFn: async ({
      question,
      withoutSources,
    }: {
      question: string;
      withoutSources?: boolean;
    }) => {
      const history = withoutSources
        ? []
        : turns.slice(-4).map((turn) => ({
            question: turn.question.slice(0, 1200),
            ...(!includeKnowledge && { answer: turn.reply.answer.slice(0, 1600) }),
          }));
      controller.current = new AbortController();
      const result = await askAssistant(
        token,
        {
          question,
          history,
          withRouting: true,
          withContinuity: true,
          ...(!withoutSources && includeKnowledge && { includeKnowledge, handoffEnvironment }),
        },
        controller.current.signal,
      );
      if (result.references?.some((reference) => reference.projectId !== roomId)) throw new Error();
      return result;
    },
  });
  const post = useMutation({
    retry: false,
    mutationFn: async ({ content }: { content: string; plan: boolean }) => {
      if (pendingPost.current?.content !== content)
        pendingPost.current = { content, requestId: crypto.randomUUID() };
      return TeamMessage.parse(await teamRequest<unknown>("/messages", token, pendingPost.current));
    },
  });
  const busy = ask.isPending || post.isPending;
  const latest = turns.at(-1)?.reply;
  const error = ask.error instanceof TeamHttpError ? ask.error.serverMessage : ask.error?.message;
  const askFailure =
    error === "TEAM_PLANNER_UNAVAILABLE"
      ? "unavailable"
      : error === "TEAM_PLANNER_BUSY"
        ? "busy"
        : "failed";

  function submitQuestion(retry?: string) {
    const question = retry ?? draft.trim();
    if (!canAsk || !question || busy) return;
    post.reset();
    if (retry) {
      setIncludeKnowledge(false);
      setHandoffEnvironment(undefined);
      setTurns([]);
      setDraft(question);
    }
    ask.mutate(
      { question, withoutSources: !!retry },
      {
        onSuccess(result) {
          const turn = { id: crypto.randomUUID(), question, ...result };
          setTurns((previous) => [...previous.slice(-3), turn]);
          setDraft("");
        },
      },
    );
  }
  function share(content: string, plan: boolean) {
    if (!content || busy) return;
    ask.reset();
    post.mutate(
      { content, plan },
      {
        onSuccess(message) {
          pendingPost.current = undefined;
          setDraft("");
          setTurns([]);
          onPosted(message.id, plan ? { includeKnowledge } : undefined);
        },
      },
    );
  }

  return (
    <div className="composer-wrap">
      {turns.length > 0 && (
        <div className="route-thread">
          <div className="mb-2 flex items-center justify-between gap-2 text-xs text-muted">
            <span className="flex min-w-0 items-center gap-2">
              <MessageCircle size={15} />
              {t("access.brand")} · <span className="truncate">{turns.at(-1)?.modelId}</span>
            </span>
            <button
              type="button"
              className="shrink-0 hover:text-fg"
              disabled={busy}
              onClick={() => {
                setTurns([]);
                ask.reset();
                post.reset();
              }}
            >
              {t("conversation.clear")}
            </button>
          </div>
          <div
            ref={transcript}
            role="log"
            aria-label={t("conversation.history")}
            className="max-h-[26dvh] space-y-3 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]"
          >
            {turns.map((turn, index) => {
              const { question, reply } = turn;
              return (
                <article key={turn.id} className="space-y-1">
                  {turn.routing?.continuity === "reset" && (
                    <div className="route-topic">{t("routing.newTopic")}</div>
                  )}
                  <p className="text-xs text-muted">{question}</p>
                  <p className="leading-relaxed">{reply.answer}</p>
                  <RouteReceipt
                    result={turn}
                    historical={index !== turns.length - 1}
                    previous={turns[index - 1]}
                    busy={busy}
                    retry={
                      index === turns.length - 1 && !draft.trim() && reply.kind === "answer"
                        ? () => submitQuestion(question)
                        : undefined
                    }
                  />
                  {prepareKnowledge && reply.kind === "answer" && !draft.trim() && (
                    <button
                      type="button"
                      disabled={busy}
                      className="text-xs text-brand hover:underline"
                      onClick={() =>
                        prepareKnowledge({
                          title: question.slice(0, 200),
                          source: `agentdesk:conversation/${crypto.randomUUID()}`,
                          content: reply.answer,
                        })
                      }
                    >
                      {t("conversation.prepareDraft")}
                    </button>
                  )}
                </article>
              );
            })}
          </div>
          {latest?.kind === "request" && !draft.trim() && (
            <div className="route-proposal mt-3 space-y-2">
              <p className="text-xs text-muted">{t("conversation.preview")}</p>
              <p className="max-h-24 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
                {latest.draft}
              </p>
              <p className="text-xs text-muted">{t("command.disclosure")}</p>
              <Button
                type="button"
                variant="primary"
                disabled={busy}
                onClick={() => share(latest.draft, true)}
              >
                {t("conversation.confirm")}
              </Button>
            </div>
          )}
        </div>
      )}
      {!turns.length && !ask.isPending && (
        <div className="scenario-chips">
          <button
            className="scenario-chip"
            disabled={busy}
            onClick={() => setDraft(t("console.orderRequest"))}
          >
            {t("console.order")}
          </button>
          <button
            className="scenario-chip"
            disabled={busy}
            onClick={() => setDraft(t("console.crossRequest"))}
          >
            {t("console.cross")}
          </button>
          <button className="scenario-chip" onClick={() => navigate("imports")}>
            {t("console.import")}
          </button>
        </div>
      )}
      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          submitQuestion();
        }}
      >
        <textarea
          ref={field}
          readOnly={busy}
          maxLength={TeamMessageContentLimit}
          aria-label={t("command.request")}
          placeholder={t(canAsk ? "conversation.placeholder" : "console.placeholder")}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            ask.reset();
            post.reset();
          }}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              canAsk
            ) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div className="composer-bar">
          <div className="composer-left flex-wrap">
            <button type="button" className="mini-btn" onClick={() => navigate("access")}>
              {t("console.bind")}
            </button>
            <button type="button" className="mini-btn" onClick={() => navigate("chat")}>
              {t("console.discuss")}
            </button>
            <button type="button" className="env-pill" onClick={showOperations}>
              {t("console.environment")}
            </button>
          </div>
          <div className="composer-right ml-auto">
            <button
              type="button"
              className="mini-btn disabled:opacity-50"
              disabled={!draft.trim() || busy}
              onClick={() => share(draft.trim(), false)}
            >
              {t("command.send")}
            </button>
            {ask.isPending ? (
              <button
                type="button"
                className="send-btn"
                aria-label={t("command.cancel")}
                onClick={() => controller.current?.abort()}
              >
                <Square className="mx-auto" size={15} />
              </button>
            ) : (
              canAsk && (
                <button
                  type="submit"
                  className="send-btn disabled:opacity-50"
                  aria-label={t("conversation.ask")}
                  disabled={busy || !draft.trim()}
                >
                  <ArrowUp className="mx-auto" size={19} />
                </button>
              )
            )}
          </div>
        </div>
        {canAsk && (
          <label className="mt-2 flex items-center gap-2 text-xs text-muted">
            <input
              type="checkbox"
              checked={includeKnowledge}
              disabled={busy}
              onChange={(event) => {
                setIncludeKnowledge(event.currentTarget.checked);
                setHandoffEnvironment(undefined);
                // A prior answer may quote reviewed material. Never resend it after opting out.
                setTurns([]);
                ask.reset();
                post.reset();
              }}
            />
            {t("conversation.useKnowledge")}
          </label>
        )}
        {canAsk && includeKnowledge && (
          <label className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
            {t("memory.sendHandoffs")}
            <select
              value={handoffEnvironment ?? ""}
              disabled={busy}
              className="rounded-lg border border-border bg-surface p-1 text-fg"
              onChange={(event) => {
                setHandoffEnvironment(
                  event.target.value
                    ? TeamMemoryRecallInput.shape.environment.parse(event.target.value)
                    : undefined,
                );
                setTurns([]);
                ask.reset();
              }}
            >
              <option value="">{t("memory.none")}</option>
              {(["development", "test", "production"] as const).map((value) => (
                <option key={value} value={value}>
                  {t(`memory.${value}`)}
                </option>
              ))}
            </select>
          </label>
        )}
        <p className="mt-2 flex items-center gap-1.5 text-xs text-muted" role="status">
          {busy && <LoaderCircle size={13} className="motion-safe:animate-spin" />}
          {t(
            post.isPending
              ? "conversation.posting"
              : ask.isPending
                ? "conversation.responding"
                : canAsk
                  ? "conversation.scope"
                  : "conversation.restricted",
          )}
        </p>
        {ask.isError && !controller.current?.signal.aborted && (
          <p role="alert" className="mt-2 text-sm text-danger">
            {t(`conversation.${askFailure}`)}
          </p>
        )}
        {post.isError && (
          <p role="alert" className="mt-2 text-sm text-danger">
            {t("conversation.postFailed")}
          </p>
        )}
      </form>
    </div>
  );
}
