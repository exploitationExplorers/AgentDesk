import { useTranslation } from "react-i18next";
import { ArrowRight, CircleHelp } from "lucide-react";
import type { Approval } from "@agentdesk/shared";
import { Button } from "@agentdesk/ui";
import { chatActionDisplay } from "../approvals/approval-display";

import { useResolveApprovals } from "../approvals/approval-queries";

// Chat shows the decision; Code owns the technical details.
export function ActionPrompt({ approval }: { approval: Approval }) {
  const { t } = useTranslation("approvals");
  const display = chatActionDisplay(approval, t);
  const action = useResolveApprovals();
  function decide(approved: boolean) {
    action.mutate({ ids: [approval.id], approved });
  }
  return (
    <section aria-label={t("chat.label")} className="rounded-2xl border bg-surface p-5 shadow-sm">
      <div className="flex items-start gap-2">
        <CircleHelp className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
        <div className="min-w-0">
          <h2 className="break-words text-[14px] font-medium leading-6">{display.title}</h2>
          <p className="mt-1 max-h-52 overflow-auto whitespace-pre-wrap break-words text-[13px] leading-6 text-muted">
            {display.detail}
          </p>
        </div>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" disabled={action.isPending} onClick={() => decide(false)}>
          {t("chat.reject")}
        </Button>
        <Button disabled={action.isPending} loading={action.isPending} onClick={() => decide(true)}>
          {t("chat.approve")}
          <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
      {action.error ? (
        <p role="alert" className="mt-2 text-xs text-danger">
          {t("decisionFailed")}
        </p>
      ) : null}
    </section>
  );
}
