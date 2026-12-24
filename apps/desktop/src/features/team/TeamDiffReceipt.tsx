import type { TeamReviewedDiff } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";

export function TeamDiffReceipt({ report }: { report: TeamReviewedDiff }) {
  const { t } = useTranslation("team");
  const { files: reviewedFiles, revision: reviewedRevision } = report;
  const reviewedRevisionShort = reviewedRevision.slice(0, 7);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5" data-testid="team-reviewed-diff">
      <span className="inline-flex items-center rounded-full border border-brand/30 bg-brand/10 px-2 py-0.5 text-[11px] font-medium text-brand">
        {t("opinion.diffModeBadge")}
      </span>

      <span className="inline-flex items-center rounded-full border border-border/70 bg-muted/10 px-2 py-0.5 text-[11px] text-muted">
        {reviewedFiles === 1
          ? t("opinion.diffReviewedFilesOne", { count: reviewedFiles })
          : t("opinion.diffReviewedFiles", { count: reviewedFiles })}
      </span>

      <span
        className="inline-flex items-center rounded-full border border-border/70 bg-muted/10 px-2 py-0.5 font-mono text-[11px] text-muted"
        title={reviewedRevision}
      >
        {reviewedRevisionShort}
      </span>
    </div>
  );
}
