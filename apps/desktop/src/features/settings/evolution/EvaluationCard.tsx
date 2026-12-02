import type { EvaluationRun } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";
import { Badge, Card } from "@agentdesk/ui";
import { formatEvolutionDate } from "./evolution-date";

export function EvaluationCard({ run, nested = false }: { run: EvaluationRun; nested?: boolean }) {
  const { t, i18n } = useTranslation("settings");
  const tokens = run.cases.reduce(
    (total, item) =>
      total +
      item.baseline.inputTokens +
      item.baseline.outputTokens +
      item.candidate.inputTokens +
      item.candidate.outputTokens,
    0,
  );
  const knownCost =
    run.cases.length > 0 &&
    run.cases.every((item) => item.baseline.costUsd !== null && item.candidate.costUsd !== null);
  const cost = knownCost
    ? run.cases.reduce(
        (total, item) => total + (item.baseline.costUsd ?? 0) + (item.candidate.costUsd ?? 0),
        0,
      )
    : null;
  const content = (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="text-[13px] font-semibold">
            {run.mode === "memory"
              ? t("evolution.evaluation.memory")
              : t("evolution.evaluation.agent")}
          </h4>
          <p className="mt-1 text-[11px] text-subtle">
            {formatEvolutionDate(run.createdAt, i18n.resolvedLanguage)} ·{" "}
            {t("evolution.evaluation.cases", {
              completed: run.cases.length,
              expected: run.expectedCaseCount,
            })}
            · {run.fullSuite ? t("evolution.evaluation.full") : t("evolution.evaluation.partial")}
          </p>
        </div>
        <Badge
          tone={
            run.eligibleForRelease ? "success" : run.status === "completed" ? "warning" : "danger"
          }
        >
          {run.eligibleForRelease
            ? t("evolution.evaluation.eligible")
            : run.status === "completed"
              ? t("evolution.evaluation.ineligible")
              : run.status === "cancelled"
                ? t("evolution.evaluation.canceled")
                : t("evolution.evaluation.failed")}
        </Badge>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          [
            t("evolution.evaluation.baselinePassed"),
            `${run.baselinePassed}/${run.expectedCaseCount}`,
          ],
          [
            t("evolution.evaluation.candidatePassed"),
            `${run.candidatePassed}/${run.expectedCaseCount}`,
          ],
          [t("evolution.evaluation.changes"), `${run.wins} / ${run.regressions}`],
          [t("evolution.evaluation.criticalFailures"), String(run.criticalFailures)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl bg-surface-2 px-3 py-2">
            <p className="text-[10px] text-subtle">{label}</p>
            <p className="mt-1 font-mono text-sm">{value}</p>
          </div>
        ))}
      </div>
      {run.gateReasons.length > 0 ? (
        <ul className="mt-3 list-disc space-y-1 pl-4 text-xs leading-6 text-muted">
          {run.gateReasons.map((reason, index) => (
            <li key={index}>{reason}</li>
          ))}
        </ul>
      ) : null}
      <p className="mt-3 break-words text-[11px] leading-6 text-subtle">
        {t("evolution.evaluation.modelSummary", {
          model: run.model ?? t("evolution.evaluation.noModel"),
          calls: run.modelCalls,
          maxCalls: run.maxModelCalls,
          tokens: tokens.toLocaleString(i18n.resolvedLanguage),
          cost: cost === null ? t("evolution.evaluation.unknownCost") : `$${cost.toFixed(4)}`,
        })}
      </p>
      <details className="mt-3">
        <summary className="cursor-pointer text-xs text-brand">
          {t("evolution.evaluation.details")}
        </summary>
        <div className="mt-3 grid gap-2">
          {run.cases.map((item) => (
            <details key={item.id} className="rounded-xl border border-border p-3">
              <summary className="cursor-pointer break-words text-xs leading-6">
                <span className={item.candidate.passed ? "text-success" : "text-danger"}>
                  {item.candidate.passed
                    ? t("evolution.evaluation.passed")
                    : t("evolution.evaluation.notPassed")}
                </span>{" "}
                · {item.title}
                {item.critical ? ` · ${t("evolution.evaluation.critical")}` : ""}
                <span className="ml-2 text-subtle">
                  {t("evolution.evaluation.baselineResult", {
                    result: t(
                      item.baseline.passed
                        ? "evolution.evaluation.passed"
                        : "evolution.evaluation.notPassed",
                    ),
                  })}
                </span>
              </summary>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                {(
                  [
                    [t("evolution.evaluation.baseline"), item.baseline],
                    [t("evolution.evaluation.candidate"), item.candidate],
                  ] as const
                ).map(([name, attempt]) => (
                  <div key={name} className="min-w-0 rounded-lg bg-surface-2 p-3">
                    <h5 className="text-xs font-medium">{name}</h5>
                    <ul className="mt-2 grid gap-1 text-[11px] leading-6">
                      {attempt.checks.map((check, index) => (
                        <li key={index} className="break-words">
                          <span className={check.passed ? "text-success" : "text-danger"}>
                            {check.passed ? "✓" : "✕"}
                          </span>{" "}
                          {check.name}：{check.detail}
                        </li>
                      ))}
                    </ul>
                    {attempt.error ? (
                      <p className="mt-2 break-words text-xs text-danger">{attempt.error}</p>
                    ) : null}
                    {attempt.tools.length > 0 ? (
                      <p className="mt-2 break-words text-[11px] text-subtle">
                        {t("evolution.evaluation.tools", { tools: attempt.tools.join(" → ") })}
                      </p>
                    ) : null}
                    {attempt.output ? (
                      <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-6 text-muted">
                        {attempt.output}
                      </pre>
                    ) : null}
                  </div>
                ))}
              </div>
            </details>
          ))}
        </div>
        <p className="mt-3 break-all font-mono text-[10px] leading-6 text-subtle">
          dataset {run.datasetId}@{run.datasetVersion}
          <br />
          grader {run.graderVersion}
          <br />
          baseline {run.baselineHash}
          <br />
          candidate {run.candidateHash}
          <br />
          {run.environment}
        </p>
      </details>
    </>
  );
  return nested ? (
    <div className="rounded-xl border border-border p-4">{content}</div>
  ) : (
    <Card className="p-5">{content}</Card>
  );
}
