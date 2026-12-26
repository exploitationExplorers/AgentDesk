import { useTranslation } from "react-i18next";
import { useId } from "react";
import type { ReactNode } from "react";
import { AlertCircle, Check } from "lucide-react";

type StepState = "done" | "current" | "pending" | "halted";

function StepMarker({ state }: { state: StepState }) {
  if (state === "done") {
    return <Check className="p47-icon" size={14} strokeWidth={2.5} aria-hidden="true" />;
  }
  if (state === "halted") {
    return <AlertCircle className="p47-icon" size={15} strokeWidth={2.25} aria-hidden="true" />;
  }
  if (state === "current") {
    return <span className="p47-halo" aria-hidden="true" />;
  }
  return <span className="p47-hollow" aria-hidden="true" />;
}

export function SopTimeline({
  title,
  status,
  steps,
  metrics,
  digest,
  children,
}: {
  title: string;
  status: string;
  steps: {
    title: string;
    caption: string;
    state: "done" | "current" | "pending" | "halted";
  }[];
  metrics: { label: string; value: string }[];
  digest?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation("team");
  const headingId = useId();
  const hasHalted = steps.some((step) => step.state === "halted");

  return (
    <section
      className="p47-card"
      aria-labelledby={headingId}
      data-halted={hasHalted ? "true" : undefined}
    >
      <header className="p47-header">
        <h2 id={headingId} className="p47-title">
          {title}
        </h2>
        <span className="p47-status" role="status" aria-live="polite">
          <span className="p47-status-dot" aria-hidden="true" />
          <span className="p47-status-label">{status}</span>
        </span>
      </header>

      <ol className="p47-timeline">
        {steps.map((step, index) => {
          const isLast = index === steps.length - 1;
          return (
            <li
              key={`${step.title}-${index}`}
              className={`p47-step p47-step-${step.state}`}
              data-state={step.state}
              aria-current={step.state === "current" ? "step" : undefined}
            >
              <div className="p47-track" aria-hidden="true">
                <span className={`p47-node p47-node-${step.state}`}>
                  <StepMarker state={step.state} />
                </span>
                {!isLast && <span className="p47-rail" />}
              </div>
              <div className="p47-content">
                <p className="p47-step-title">{step.title}</p>
                {step.caption && <p className="p47-step-caption">{step.caption}</p>}
              </div>
            </li>
          );
        })}
      </ol>

      {(metrics.length > 0 || Boolean(digest)) && (
        <div className="p47-summary">
          {metrics.length > 0 && (
            <dl className="p47-metrics">
              {metrics.map((metric, index) => (
                <div key={`${metric.label}-${index}`} className="p47-metric">
                  <dt className="p47-metric-label">{metric.label}</dt>
                  <dd className="p47-metric-value">{metric.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {digest && (
            <div className="p47-digest-wrap">
              <span className="shrink-0">{t("automations.digest")}</span>
              <code className="p47-digest" tabIndex={0} title={digest}>
                {digest}
              </code>
            </div>
          )}
        </div>
      )}

      {children != null && <footer className="p47-actions">{children}</footer>}
    </section>
  );
}
