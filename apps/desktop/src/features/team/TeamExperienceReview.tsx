import { useState, useRef, useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { GitCommitHorizontal, BookOpenCheck, ScanSearch, Check } from "lucide-react";
import {
  TeamExperienceComparison,
  TeamExperienceReceipt,
  type TeamExperienceDraft,
  type TeamExperienceReview as ReviewInput,
} from "@agentdesk/shared";
import { Button } from "@agentdesk/ui";
import { teamRequest, TeamHttpError } from "./team-api";

import { TeamReviewLessons } from "./TeamReviewLessons";
import { useTeamExperienceQueue, useTeamReviewLessons } from "./use-team-experience-queue";

interface ReviewProps {
  initialTaskId?: string;
  roomId: string;
  memberId: string;
  token: string;
}
const path = "/memory/experience";

export function TeamExperienceReview({ roomId, memberId, token, initialTaskId }: ReviewProps) {
  const { t } = useTranslation("team");
  const [selectedId, select] = useState(initialTaskId);
  const client = useQueryClient();
  const queue = useTeamExperienceQueue(roomId, memberId, token, initialTaskId);
  const target = useRef<HTMLElement>(null);
  const receipt = queue.data?.recent.find((item) => item.taskId === initialTaskId);
  const ready = Boolean(queue.data);
  useEffect(() => {
    if (!initialTaskId || !ready) return;
    const element = document.getElementById(`experience-${initialTaskId}`) ?? target.current;
    element?.focus({ preventScroll: true });
    element?.scrollIntoView({ block: "center" });
  }, [initialTaskId, ready]);
  const review = useMutation({
    gcTime: 0,
    mutationFn: async (input: ReviewInput) => {
      const receipt = TeamExperienceReceipt.parse(
        await teamRequest<unknown>(`${path}/review`, token, input),
      );
      if (
        receipt.roomId !== roomId ||
        receipt.taskId !== input.taskId ||
        receipt.revision !== input.revision ||
        receipt.attempt !== input.attempt ||
        receipt.action !== input.action
      )
        throw new Error("TEAM_EXPERIENCE_SCOPE");
      return receipt;
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["team", roomId, memberId, "knowledge"] });
    },
    onError: (error) => {
      if (error instanceof TeamHttpError && error.status === 409) void queue.refetch();
    },
  });
  if (queue.error instanceof TeamHttpError && queue.error.status === 404) return null;
  const data = queue.data;
  if (!queue.error && (!data || (!data.total && !data.recent.length))) return null;
  const active = selectedId
    ? data?.drafts.find((item) => item.taskId === selectedId)
    : data?.drafts[0];
  return (
    <section
      ref={target}
      tabIndex={-1}
      aria-label={t("experience.title")}
      className="grid min-w-0 gap-3 rounded-xl border border-border bg-surface p-4 text-sm [overflow-wrap:anywhere] lg:col-span-2"
    >
      <header className="flex flex-wrap items-center gap-2">
        <BookOpenCheck size={17} className="text-brand" />
        <h3 className="font-medium">{t("experience.title")}</h3>
        {data && (
          <span className="rounded-full bg-surface-2 px-2 py-1 text-xs text-muted">
            {t("experience.pending", { total: data.total })}
          </span>
        )}
      </header>
      {queue.isError && (
        <p role="alert" className="text-danger">
          {t("experience.error")}{" "}
          <Button size="sm" variant="outline" onClick={() => void queue.refetch()}>
            {t("experience.retry")}
          </Button>
        </p>
      )}
      {review.isSuccess && (
        <p role="status" className="text-brand">
          {t(review.data.action === "approve" ? "experience.saved" : "experience.dismissed")}
        </p>
      )}
      {selectedId && !active && data?.drafts.length ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            select(undefined);
            review.reset();
          }}
        >
          {t("experience.select")}
        </Button>
      ) : null}
      {active && data && !queue.isError && (
        <>
          <p className="text-xs leading-5 text-muted">{t("experience.description")}</p>
          {data.drafts.length > 1 && (
            <select
              className="min-w-0 rounded-lg border border-border bg-surface-2 p-2"
              disabled={review.isPending}
              aria-label={t("experience.select")}
              value={active.taskId}
              onChange={(event) => {
                select(event.target.value);
                review.reset();
              }}
            >
              {data.drafts.map((item) => (
                <option key={item.taskId} value={item.taskId}>
                  {item.title} · {item.revision.slice(0, 8)}
                </option>
              ))}
            </select>
          )}
          <ExperienceEditor
            key={[roomId, memberId, active.taskId, active.attempt, active.revision].join(":")}
            memberId={memberId}
            draft={active}
            token={token}
            busy={review.isPending}
            error={review.error}
            onReview={review.mutate}
            reset={review.reset}
          />
        </>
      )}
      {!!data?.recent.length && (
        <details
          open={receipt ? true : undefined}
          className="border-t border-border pt-3 text-xs text-muted"
        >
          <summary className="cursor-pointer">{t("experience.history")}</summary>
          {data.recent.map((item) => (
            <div
              id={`experience-${item.taskId}`}
              tabIndex={-1}
              key={item.taskId}
              className="mt-3 space-y-1"
            >
              <p className="font-medium text-fg">
                {t(item.action === "approve" ? "experience.approved" : "experience.ignored")} ·{" "}
                {item.revision.slice(0, 10)} · {new Date(item.reviewedAt).toLocaleString()}
              </p>
              <p>{t("experience.trace", { task: item.taskId, member: item.reviewedBy })}</p>
              {item.reason && <p>{item.reason}</p>}
            </div>
          ))}
        </details>
      )}
    </section>
  );
}

interface EditorProps {
  memberId: string;
  draft: TeamExperienceDraft;
  token: string;
  busy: boolean;
  error: Error | null;
  onReview: (input: ReviewInput) => void;
  reset: () => void;
}

function ExperienceEditor({ draft, memberId, token, busy, error, onReview, reset }: EditorProps) {
  const { t } = useTranslation("team");
  const [content, setContent] = useState(draft.content);
  const [reason, setReason] = useState("");
  const { taskId, revision, attempt } = draft;
  const identity = { taskId, revision, attempt };
  const { t: projectText } = useTranslation("projects");
  const sources = useTeamReviewLessons(draft, memberId, token);
  const lessons = sources.isError ? [] : (sources.data ?? []);
  const lines = new Set(content.split("\n").map((line) => line.trim()));
  const ids = lessons.filter((item) => lines.has(item.content)).map((item) => item.messageId);
  const submission = { ...identity, content, ...(ids.length ? { lessonMessageIds: ids } : {}) };
  const preview = useMutation({
    gcTime: 0,
    mutationFn: async () =>
      TeamExperienceComparison.parse(
        await teamRequest<unknown>(`${path}/preview`, token, submission),
      ),
  });
  function edit(text: string) {
    setContent(text);
    setReason("");
    preview.reset();
    reset();
  }
  const result = preview.data;
  const needsReason = result?.matches.some((item) => item.relation === "conflict");
  const duplicate = result?.matches.some((item) => item.relation === "duplicate");
  const failure = preview.error ?? error;
  const stale = failure instanceof TeamHttpError && failure.status === 409;
  const unsafe =
    failure instanceof TeamHttpError && failure.serverMessage === "TEAM_EXPERIENCE_UNSAFE";
  return (
    <div className="grid min-w-0 gap-3 md:grid-cols-2">
      <div className="min-w-0 space-y-2">
        <h4 className="font-medium">{draft.title}</h4>
        <p className="flex flex-wrap items-center gap-1 text-xs text-muted">
          <GitCommitHorizontal size={14} />
          <code title={revision}>{revision.slice(0, 10)}</code> ·{" "}
          {t("experience.checks", { attempt, checks: draft.passedChecks })}
        </p>
        <details className="text-xs text-muted">
          <summary className="cursor-pointer">{t("experience.original")}</summary>
          <p className="my-2 whitespace-pre-wrap">{draft.content}</p>
          <code>
            {taskId} · {revision}
          </code>
        </details>
        <label className="grid gap-1 text-xs">
          {t("experience.content")}
          <textarea
            rows={4}
            maxLength={2000}
            disabled={busy || preview.isPending}
            value={content}
            onChange={(event) => edit(event.target.value)}
            className="min-w-0 rounded-lg border border-border bg-surface-2 p-3 text-sm leading-6"
          />
        </label>
        {sources.isError &&
          !(sources.error instanceof TeamHttpError && sources.error.status === 400) && (
            <div role="status" className="text-xs text-muted">
              {projectText("knowledge.lessonError")}{" "}
              <Button
                size="sm"
                variant="ghost"
                disabled={busy || sources.isFetching}
                onClick={() => {
                  preview.reset();
                  void sources.refetch();
                }}
              >
                {t("experience.retry")}
              </Button>
            </div>
          )}
        <TeamReviewLessons
          lessons={lessons}
          content={content}
          busy={busy || preview.isPending}
          conflict={Boolean(needsReason)}
          onChange={edit}
        />
      </div>
      <div className="min-w-0 space-y-2 rounded-lg bg-surface-2 p-3 text-xs" aria-live="polite">
        <h4 className="flex items-center gap-2 font-medium">
          <ScanSearch size={16} className="text-brand" />
          {t("experience.reference")}
        </h4>
        {!result && <p className="leading-5 text-muted">{t("experience.hint")}</p>}
        {result && !result.matches.length && <p>{t("experience.noMatch")}</p>}
        <div className="max-h-52 space-y-3 overflow-auto">
          {result?.matches.map((item) => (
            <article key={item.entryId} className="space-y-1">
              <strong className={item.relation === "related" ? "text-brand" : "text-danger"}>
                {t(`experience.${item.relation}`)}
              </strong>
              <p>
                {item.title} ·{" "}
                {t("memory.sourceVersion", { source: item.source, version: item.version })}
              </p>
              <blockquote className="border-l-2 border-border pl-2 leading-5 text-muted">
                {item.excerpt}
              </blockquote>
            </article>
          ))}
        </div>
        {needsReason && !duplicate && (
          <label className="grid gap-1">
            {t("experience.reason")}
            <textarea
              className="min-w-0 rounded-lg border border-border bg-surface p-2"
              value={reason}
              maxLength={500}
              disabled={busy}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
        )}
      </div>
      {failure && (
        <p role="alert" className="text-xs text-danger md:col-span-2">
          {t(stale ? "experience.stale" : unsafe ? "experience.unsafe" : "experience.error")}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2 md:col-span-2">
        <Button
          size="sm"
          variant="ghost"
          disabled={busy || preview.isPending}
          onClick={() => onReview({ ...identity, action: "dismiss" })}
        >
          {t("experience.dismiss")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!content.trim() || busy || preview.isPending || sources.isFetching}
          onClick={() => {
            reset();
            setReason("");
            preview.mutate();
          }}
        >
          {t("experience.compare")}
        </Button>
        <Button
          size="sm"
          variant="primary"
          disabled={!result || busy || stale || duplicate || (needsReason && !reason.trim())}
          onClick={() => {
            if (result)
              onReview({
                ...submission,
                action: "approve",
                fingerprint: result.fingerprint,
                reason: reason.trim() || undefined,
              });
          }}
        >
          <Check size={14} />
          {t("experience.approve")}
        </Button>
      </div>
    </div>
  );
}
