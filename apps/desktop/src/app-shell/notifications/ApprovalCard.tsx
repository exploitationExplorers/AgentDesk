import { ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Approval } from "@agentdesk/shared";
import { Badge, Button, motion, popVariants, useIsPresent } from "@agentdesk/ui";
import { chatActionDisplay } from "../../features/approvals/approval-display";

export function ApprovalCard({
  approval,
  pending,
  onDecision,
}: {
  approval: Approval;
  pending: boolean;
  onDecision: (approved: boolean) => void;
}) {
  const { t } = useTranslation("approvals");
  const isPresent = useIsPresent();
  const { title, detail } = chatActionDisplay(approval, t);
  return (
    <motion.div
      layout
      inert={!isPresent}
      aria-hidden={!isPresent}
      variants={popVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      className="pointer-events-auto rounded-2xl border border-warning/40 bg-elevated p-4 shadow-2xl"
    >
      <div className="flex items-start gap-3">
        <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-[13px] font-semibold">{title}</p>
            <Badge tone="neutral">{t(`kind.${approval.kind}`)}</Badge>
            <Badge tone={approval.risk === "dangerous" ? "danger" : "warning"}>
              {t(`risk.${approval.risk}`)}
            </Badge>
          </div>
          <p className="mt-2 max-h-44 overflow-auto whitespace-pre-wrap break-words text-xs leading-5 text-muted">
            {detail}
          </p>
          <div className="mt-3 flex justify-end gap-2">
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => onDecision(false)}>
              {t("reject")}
            </Button>
            <Button size="sm" variant="primary" disabled={pending} onClick={() => onDecision(true)}>
              {t("approve")}
            </Button>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
