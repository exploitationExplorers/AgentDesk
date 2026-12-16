import { TeamSurfaceResults } from "./TeamSurfaceResults";
import type { TeamOperation } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";
export function TeamCommandReceipts({
  operations,
  openOperations,
}: {
  operations: TeamOperation[];
  openOperations: () => void;
}) {
  const { t } = useTranslation("team");
  if (!operations.length) return null;
  return (
    <>
      <div className="flex items-center justify-between pt-1">
        <strong className="text-xs text-[#c2c4d1]">
          {t("command.relatedOperations", { count: operations.length })}
        </strong>
        <button
          type="button"
          className="text-xs text-[#c2acff] hover:underline"
          onClick={openOperations}
        >
          {t("page.tabs.operations")}
        </button>
      </div>
      {operations.map((operation) => {
        const order = operation.preview.order;
        return (
          <div
            key={operation.id}
            className="space-y-2 rounded-2xl border border-white/10 bg-linear-to-br from-[#2d2745] to-[#1c1d28] p-3.5 text-xs [overflow-wrap:anywhere]"
          >
            <div className="flex items-center justify-between gap-2">
              <strong className="text-sm text-[#f5f5fa]">
                {operation.preview.restoresOperationId
                  ? t("access.restore")
                  : (operation.preview.connector?.targetName ?? t("operations.updateGoal"))}
              </strong>
              <span className="rounded-md border border-[#79f1bf20] bg-[#60cf9d0d] px-2 py-0.5 text-[11px] text-[#86f4c4]">
                {t(`operations.status.${operation.status}`)}
              </span>
            </div>
            <TeamSurfaceResults operation={operation} />
            {order ? (
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-xl bg-black/20 px-3 py-2 text-center">
                <div>
                  <b className="block text-xl tabular-nums text-[#f5f5fa]">
                    #{order.beforePosition}
                  </b>
                  <small className="text-[11px] text-[#9c9eaf]">{order.beforeValue}</small>
                </div>
                <span className="text-[#c2acff]">→</span>
                <div>
                  <b className="block text-xl tabular-nums text-[#86f4c4]">
                    #{order.afterPosition}
                  </b>
                  <small className="text-[11px] text-[#86f4c4]">{order.afterValue}</small>
                </div>
              </div>
            ) : (
              <p className="text-[#b5b7c5]">
                {operation.preview.before.value || t("operations.unset")} →{" "}
                {operation.preview.after || t("operations.unset")}
              </p>
            )}
          </div>
        );
      })}
    </>
  );
}
