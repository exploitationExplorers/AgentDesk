import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { ProjectKnowledgeReview } from "@agentdesk/shared";
import { Badge, Button, Input, Label } from "@agentdesk/ui";

const MILLISECONDS_PER_DAY = 86_400_000;

export function ProjectKnowledgeReviewDeadline({ review }: { review?: ProjectKnowledgeReview }) {
  const { t, i18n } = useTranslation("projects");
  if (!review?.reviewDueAt) return null;
  const dueDate = new Date(review.reviewDueAt);
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
      {dueDate.getTime() <= Date.now() && <Badge tone="warning">{t("knowledgeReview.due")}</Badge>}
      <span>
        {t("knowledgeReview.next")}{" "}
        <time dateTime={review.reviewDueAt}>{dueDate.toLocaleString(i18n.resolvedLanguage)}</time>
      </span>
    </div>
  );
}

export function ProjectKnowledgeReviewForm({
  label,
  review,
  pending,
  saving,
  onReview,
}: {
  label: string;
  review?: ProjectKnowledgeReview;
  pending: boolean;
  saving: boolean;
  onReview: (reviewAfterDays: number | null) => void;
}) {
  const { t } = useTranslation("projects");
  const intervalId = useId();
  const initialInterval = review?.reviewDueAt
    ? Math.round(
        (Date.parse(review.reviewDueAt) - Date.parse(review.reviewedAt)) / MILLISECONDS_PER_DAY,
      )
    : undefined;
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const days = new FormData(event.currentTarget).get("reviewAfterDays");
        onReview(days ? Number(days) : null);
      }}
    >
      <div>
        <Label htmlFor={intervalId}>{t("knowledgeReview.interval")}</Label>
        <Input
          id={intervalId}
          name="reviewAfterDays"
          type="number"
          min={1}
          max={365}
          step={1}
          defaultValue={initialInterval}
          placeholder={t("knowledgeReview.noDeadline")}
          className="w-32"
          disabled={pending}
        />
      </div>
      <Button type="submit" disabled={pending} loading={saving}>
        {label}
      </Button>
    </form>
  );
}

export function ProjectKnowledgeReviewHistory({
  reviews,
}: {
  reviews: readonly ProjectKnowledgeReview[];
}) {
  const { t, i18n } = useTranslation("projects");
  if (!reviews.length) return null;
  return (
    <details className="rounded-lg border border-border p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        {t("knowledgeReview.history", { count: reviews.length })}
      </summary>
      <ol className="mt-2 space-y-2">
        {[...reviews].reverse().map((review, index) => (
          <li
            key={reviews.length - index}
            className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted"
          >
            <span>
              {review.previousVersion === review.version
                ? t("knowledgeReview.reviewed", { version: review.version })
                : review.previousVersion === null
                  ? t("knowledgeReview.firstApproval", { version: review.version })
                  : t("knowledgeReview.changed", {
                      previous: review.previousVersion,
                      version: review.version,
                    })}
            </span>
            <time dateTime={review.reviewedAt}>
              {new Date(review.reviewedAt).toLocaleString(i18n.resolvedLanguage)}
            </time>
          </li>
        ))}
      </ol>
    </details>
  );
}
