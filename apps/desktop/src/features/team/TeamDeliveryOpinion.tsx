import { useId, useState } from "react";
import { MessageSquare, Shield } from "lucide-react";
import { useTranslation } from "react-i18next";
import { teamCanRunCode } from "@agentdesk/shared";
import type { TeamDetail, TeamMessage, TeamTask } from "@agentdesk/shared";
import { TeamDiffReviewCommand } from "./TeamDiffReviewCommand";

const MAX_PROMPT_LENGTH = 4000;

export type TeamDeliveryOpinionProps = {
  task: TeamTask;
  detail: TeamDetail;
  busy: boolean;
  onRequest: (connectionId: string, content: string, reviewDiff?: true) => void;
  onLocateMessage: (messageId: string) => void;
};

const STATUS_BADGE_CLASSES = {
  replied: "border-brand/30 bg-brand/10 text-brand",
  pending: "border-border bg-muted/10 text-muted",
  failed: "border-danger/30 bg-danger/10 text-danger",
  cancelled: "border-border/70 bg-muted/10 text-muted",
} as const;

export function TeamDeliveryOpinion({
  task,
  detail,
  busy,
  onRequest,
  onLocateMessage,
}: TeamDeliveryOpinionProps) {
  const { t } = useTranslation("team");
  const diffHintId = useId();
  const [form, setForm] = useState<{
    key: string;
    connectionId: string;
    prompt?: string;
    reviewDiff: boolean;
  }>({
    key: "",
    connectionId: "",
    reviewDiff: false,
  });

  if (task.status !== "submitted" || !task.delivery) return null;

  const { delivery } = task;
  const runnerConnectionId = task.runnerConnectionId?.trim();
  const hasRunnerConnection = Boolean(runnerConnectionId);
  const deliveryKey = `${task.id}:${task.attempt}:${delivery.revision}`;
  const labels = new Map<string, string>();
  const reviewers: Array<{ id: string; label: string; canReviewDiff: boolean }> = [];
  for (const member of detail.members) {
    const canReviewDiff = teamCanRunCode(detail.room, member);
    for (const connection of member.connections ?? []) {
      const label = t("opinion.connectionOption", {
        member: member.name,
        connection: `${connection.name} · ${connection.id.slice(0, 6)}`,
      });
      labels.set(connection.id, label);
      if (hasRunnerConnection && !member.revoked && connection.id !== runnerConnectionId) {
        reviewers.push({ id: connection.id, label, canReviewDiff });
      }
    }
  }

  const active =
    form.key === deliveryKey ? form : { key: deliveryKey, connectionId: "", reviewDiff: false };
  const { reviewDiff } = active;
  const diffReviewers = reviewers.filter((reviewer) => reviewer.canReviewDiff);
  const availableReviewers = reviewDiff ? diffReviewers : reviewers;
  const connectionId = availableReviewers.some((reviewer) => reviewer.id === active.connectionId)
    ? active.connectionId
    : "";

  // Prefill only title, revision, and checks; never copy logs, review notes, or summary text.
  const checks = delivery.checks
    .map((check) => t("opinion.promptCheck", { name: check.name, exitCode: check.exitCode }))
    .join(", ");
  const defaultPrompt = t(reviewDiff ? "opinion.defaultDiffPrompt" : "opinion.defaultPrompt", {
    title: task.title,
    revision: delivery.revision,
    checks,
  }).slice(0, MAX_PROMPT_LENGTH);

  const content = active.prompt ?? defaultPrompt;
  const trimmed = content.trim();
  const canSubmit =
    hasRunnerConnection &&
    !busy &&
    Boolean(connectionId) &&
    trimmed.length > 0 &&
    content.length <= MAX_PROMPT_LENGTH;

  const messages: readonly TeamMessage[] = detail.messages;
  const matching = messages.filter(
    (message) =>
      message.taskId === task.id &&
      message.deliveryReview?.attempt === task.attempt &&
      message.deliveryReview?.revision === delivery.revision,
  );
  const replies = new Map(
    messages.flatMap((message) =>
      message.authorKind === "agent" && message.replyToId
        ? [[message.replyToId, message] as const]
        : [],
    ),
  );
  const priorReviews = matching.map((request) => {
    const targets = request.mentionConnectionIds ?? [];
    const candidate = replies.get(request.id);
    const reply = candidate?.authorConnectionId === targets[0] ? candidate : undefined;
    const deliveryStatus = request.deliveries?.[0]?.status;
    const status = reply
      ? "replied"
      : deliveryStatus === "failed" || deliveryStatus === "cancelled"
        ? deliveryStatus
        : "pending";
    const label =
      (targets[0] ? labels.get(targets[0]) : undefined) ??
      request.deliveries?.[0]?.name ??
      t("opinion.unknownReviewer");
    const isDiffReview = request.deliveryReview?.reviewDiff === true;
    const reviewedFiles = isDiffReview ? reply?.reviewedDiff?.files : undefined;
    return { request, reply, label, status, isDiffReview, reviewedFiles } as const;
  });
  const pending = priorReviews.some(
    ({ request, status }) =>
      status === "pending" && request.mentionConnectionIds?.[0] === connectionId,
  );

  return (
    <details
      className="mt-2 rounded-xl border border-border/70 px-3 py-2 text-xs"
      data-testid="team-delivery-opinion"
    >
      <summary className="cursor-pointer select-none font-medium">
        {priorReviews.length > 0
          ? t("opinion.summaryWithCount", { count: priorReviews.length })
          : t("opinion.summary")}
      </summary>
      <div className="mt-2.5 space-y-2.5">
        {hasRunnerConnection ? (
          <>
            {!reviewDiff && <p className="leading-relaxed text-muted">{t("opinion.disclosure")}</p>}
            <form
              className="space-y-2.5"
              onSubmit={(event) => {
                event.preventDefault();
                if (!canSubmit || pending) return;
                if (reviewDiff) {
                  onRequest(connectionId, trimmed, true);
                } else {
                  onRequest(connectionId, trimmed);
                }
              }}
            >
              <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-border/70 bg-muted/5 px-2.5 py-2 transition hover:border-brand/40">
                <input
                  type="checkbox"
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-brand"
                  checked={reviewDiff}
                  disabled={busy}
                  aria-describedby={diffHintId}
                  onChange={(event) => {
                    const nextReviewDiff = event.currentTarget.checked;
                    const nextReviewers = nextReviewDiff ? diffReviewers : reviewers;
                    const nextConnectionId = nextReviewers.some(
                      (reviewer) => reviewer.id === connectionId,
                    )
                      ? connectionId
                      : "";
                    setForm({
                      ...active,
                      reviewDiff: nextReviewDiff,
                      connectionId: nextConnectionId,
                    });
                  }}
                />
                <span className="min-w-0 space-y-0.5">
                  <span className="block font-medium">{t("opinion.diffToggleLabel")}</span>
                  <span id={diffHintId} className="block text-[11px] leading-relaxed text-muted">
                    {t("opinion.diffToggleHint")}
                  </span>
                </span>
              </label>
              {reviewDiff ? (
                <div className="flex items-start gap-2 rounded-xl border border-brand/25 bg-brand/5 px-2.5 py-2 text-[11px] leading-relaxed text-muted">
                  <Shield size={13} className="mt-0.5 shrink-0 text-brand" aria-hidden="true" />
                  <p>{t("opinion.diffDisclosure")}</p>
                </div>
              ) : null}
              <label className="block space-y-1">
                <span className="block font-medium">{t("opinion.reviewerLabel")}</span>
                <select
                  className="w-full rounded-lg border border-border bg-transparent px-2.5 py-1.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                  value={connectionId}
                  disabled={busy || availableReviewers.length === 0}
                  onChange={(event) =>
                    setForm({ ...active, connectionId: event.currentTarget.value })
                  }
                >
                  <option value="">{t("opinion.selectPlaceholder")}</option>
                  {availableReviewers.map((reviewer) => (
                    <option key={reviewer.id} value={reviewer.id}>
                      {reviewer.label}
                    </option>
                  ))}
                </select>
              </label>
              {availableReviewers.length === 0 ? (
                <p className="text-muted">
                  {reviewDiff ? t("opinion.noDiffReviewers") : t("opinion.noReviewers")}
                </p>
              ) : null}
              <label className="block space-y-1">
                <span className="flex items-center justify-between gap-2">
                  <span className="font-medium">{t("opinion.promptLabel")}</span>
                  <span className="text-muted">
                    {t("opinion.promptCount", { count: content.length, max: MAX_PROMPT_LENGTH })}
                  </span>
                </span>
                <textarea
                  className="w-full rounded-lg border border-border bg-transparent p-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                  rows={3}
                  maxLength={MAX_PROMPT_LENGTH}
                  disabled={busy}
                  value={content}
                  onChange={(event) => setForm({ ...active, prompt: event.currentTarget.value })}
                />
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button type="submit" className="cc-primary" disabled={!canSubmit || pending}>
                  {t("opinion.submit")}
                </button>
                {pending ? (
                  <span className="text-[11px] text-muted">{t("opinion.pending")}</span>
                ) : null}
              </div>
            </form>
          </>
        ) : (
          <p className="text-muted">{t("opinion.runnerMissing")}</p>
        )}
        {priorReviews.length > 0 ? (
          <div className="space-y-2 border-t border-border/50 pt-2.5">
            <p className="font-medium text-muted">{t("opinion.priorHeading")}</p>
            <ul className="space-y-1.5">
              {priorReviews.map(
                ({ request, reply, label, status, isDiffReview, reviewedFiles }) => (
                  <li
                    key={request.id}
                    className="rounded-xl border border-border/70 bg-muted/5 px-2.5 py-2"
                  >
                    <button
                      type="button"
                      className="flex w-full flex-wrap items-center justify-between gap-1.5 rounded-lg text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                      onClick={() => onLocateMessage(reply?.id ?? request.id)}
                    >
                      <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-brand hover:underline">
                        <MessageSquare size={12} className="shrink-0" aria-hidden="true" />
                        <span className="truncate">{label}</span>
                      </span>
                      <span className="flex flex-wrap items-center gap-1">
                        {isDiffReview ? (
                          <span className="inline-flex items-center rounded-full border border-brand/30 bg-brand/10 px-2 py-0.5 text-[11px] font-medium text-brand">
                            {t("opinion.diffModeBadge")}
                          </span>
                        ) : null}
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATUS_BADGE_CLASSES[status]}`}
                        >
                          {t(`opinion.status.${status}`)}
                        </span>
                        {reviewedFiles !== undefined ? (
                          <span className="inline-flex items-center rounded-full border border-border/70 bg-muted/10 px-2 py-0.5 text-[11px] text-muted">
                            {reviewedFiles === 1
                              ? t("opinion.diffReviewedFilesOne", { count: reviewedFiles })
                              : t("opinion.diffReviewedFiles", { count: reviewedFiles })}
                          </span>
                        ) : null}
                      </span>
                    </button>
                    {isDiffReview && request.deliveries?.[0]?.status === "queued" ? (
                      <TeamDiffReviewCommand requestId={request.id} />
                    ) : null}
                  </li>
                ),
              )}
            </ul>
          </div>
        ) : null}
      </div>
    </details>
  );
}
