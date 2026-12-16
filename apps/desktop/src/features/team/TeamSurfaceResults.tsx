import type { TeamOperation } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";
export function TeamSurfaceResults({ operation }: { operation: TeamOperation }) {
  const { t } = useTranslation("team");
  if (operation.status !== "completed" || !operation.execution.surfaceChecks?.length) return null;
  return (
    <ul className="team-checks my-3 space-y-1.5 text-xs">
      {operation.execution.surfaceChecks.map((check) => {
        const result = check.result;
        const state = result
          ? result.matches
            ? "matched"
            : "mismatch"
          : check.superseded
            ? "superseded"
            : Date.now() >= Date.parse(check.expiresAt)
              ? "overdue"
              : "waiting";
        return (
          <li key={check.id} className="rounded-lg border border-current/15 p-2">
            <div className="flex flex-wrap justify-between gap-2">
              <b>{t(`access.surfaces.${check.surface}`)}</b>
              <span className={state === "mismatch" ? "text-danger" : ""}>
                {t(`access.${state}`)} {result && `#${result.position}`}
              </span>
            </div>
            {result && (
              <details className="mt-1 break-all opacity-80">
                <summary>{t("access.evidence")}</summary>
                <code>{result.evidenceSha256}</code>
              </details>
            )}
          </li>
        );
      })}
    </ul>
  );
}
