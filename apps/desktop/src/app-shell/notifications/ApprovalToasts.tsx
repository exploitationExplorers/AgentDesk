import { useQuery } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AnimatePresence, Button } from "@agentdesk/ui";
import {
  pendingApprovalsQuery,
  useResolveApprovals,
} from "../../features/approvals/approval-queries";
import { ApprovalCard } from "./ApprovalCard";

export function ApprovalToasts() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // Chat and Code render decisions alongside their own task context.
  if (pathname === "/" || pathname === "/code") return null;
  return <ApprovalQueue />;
}

function ApprovalQueue() {
  const { t } = useTranslation("approvals");
  const { data } = useQuery(pendingApprovalsQuery);
  const resolve = useResolveApprovals();
  const pending = data?.filter((approval) => approval.kind !== "question") ?? [];
  const nextApproval = pending[0];
  if (!nextApproval) return null;
  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-40 flex w-[min(380px,calc(100vw-2.5rem))] flex-col gap-2">
      {pending.length > 1 ? (
        <div className="pointer-events-auto flex items-center justify-between rounded-xl border border-warning/30 bg-elevated/95 px-3 py-2 text-[12px] text-muted shadow-lg">
          <span>{t("pending", { count: pending.length })}</span>
          <Button
            size="sm"
            variant="ghost"
            disabled={resolve.isPending}
            onClick={() => resolve.mutate({ ids: pending.map(({ id }) => id), approved: false })}
          >
            {t("dismissAll")}
          </Button>
        </div>
      ) : null}
      <AnimatePresence initial={false} mode="wait">
        <ApprovalCard
          key={nextApproval.id}
          approval={nextApproval}
          pending={resolve.isPending}
          onDecision={(approved) => resolve.mutate({ ids: [nextApproval.id], approved })}
        />
      </AnimatePresence>
      {resolve.isError ? (
        <p role="alert" className="rounded-lg bg-elevated p-2 text-xs text-danger">
          {t("decisionFailed")}
        </p>
      ) : null}
      {pending.length > 1 ? (
        <p className="text-right text-[12px] text-muted">
          {t("remaining", { count: pending.length - 1 })}
        </p>
      ) : null}
    </div>
  );
}
