import { Button } from "@agentdesk/ui";
import { Check, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
export function CollaborationDecision({
  pending,
  canContinue,
  onDecision,
}: {
  pending: boolean;
  canContinue: boolean;
  onDecision: (decision: "continue" | "agree") => void;
}) {
  const { t } = useTranslation("team");
  return (
    <div className="cc-decision-card flex flex-wrap items-center justify-between gap-3">
      <div>
        <div className="text-[13.5px] font-semibold text-fg">{t("discussion.decision")}</div>
        <div className="mt-0.5 text-[12px] text-muted">
          {canContinue ? t("discussion.decisionHint") : t("discussion.finalHint")}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={pending || !canContinue}
          onClick={() => onDecision("continue")}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          {t("discussion.resume")}
        </Button>
        <Button size="sm" variant="primary" disabled={pending} onClick={() => onDecision("agree")}>
          <Check className="h-3.5 w-3.5" />
          {t("discussion.accept")}
        </Button>
      </div>
    </div>
  );
}
