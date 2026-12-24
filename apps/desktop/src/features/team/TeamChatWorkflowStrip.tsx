import { revealInlineNearest } from "./reveal-inline-nearest";
import { ArrowRight, Check, CircleAlert, CircleStop, Clock3, LoaderCircle } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { TeamAgentIcon } from "./command/TeamAgentIcon";
import type { WorkflowStep, WorkflowStepStatus } from "./team-chat-graph";

interface TeamChatWorkflowStripProps {
  steps: WorkflowStep[];
  activeCount: number;
  handoffCount: number;
  onJumpToMessage: (messageId: string) => void;
}

const STEP_TONES: Record<WorkflowStepStatus, string> = {
  done: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 hover:border-emerald-500/45 dark:text-emerald-300",
  replied:
    "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 hover:border-emerald-500/45 dark:text-emerald-300",
  running: "border-brand/35 bg-brand/10 font-semibold text-brand hover:border-brand/55",
  queued: "border-border bg-surface text-muted hover:border-brand/35 hover:text-fg",
  stale:
    "border-amber-500/35 bg-amber-500/10 text-amber-700 hover:border-amber-500/50 dark:text-amber-300",
  failed: "border-danger/35 bg-danger/10 text-danger hover:border-danger/55",
  cancelled: "border-dashed border-border bg-surface text-muted hover:border-border",
};

function StepStatusIcon({ status }: { status: WorkflowStepStatus }) {
  if (status === "done" || status === "replied") {
    return <Check size={11} aria-hidden="true" className="shrink-0" />;
  }
  if (status === "running") {
    return (
      <LoaderCircle size={11} aria-hidden="true" className="shrink-0 motion-safe:animate-spin" />
    );
  }
  if (status === "failed") {
    return <CircleAlert size={11} aria-hidden="true" className="shrink-0" />;
  }
  if (status === "cancelled") {
    return <CircleStop size={11} aria-hidden="true" className="shrink-0" />;
  }
  return <Clock3 size={11} aria-hidden="true" className="shrink-0" />;
}

export function TeamChatWorkflowStrip({
  steps,
  activeCount,
  handoffCount,
  onJumpToMessage,
}: TeamChatWorkflowStripProps) {
  const { t } = useTranslation("team");
  const stripRef = useRef<HTMLDivElement>(null);
  const trackedStepsRef = useRef<{ length: number; lastStepId: string | null }>({
    length: 0,
    lastStepId: null,
  });
  const lastStepId = steps.length > 0 ? (steps[steps.length - 1]?.id ?? null) : null;

  useLayoutEffect(() => {
    const prev = trackedStepsRef.current;
    const hasNewStep =
      steps.length > 0 && (lastStepId !== prev.lastStepId || steps.length > prev.length);
    trackedStepsRef.current = { length: steps.length, lastStepId };

    if (!hasNewStep) return;
    const container = stripRef.current;
    if (!container) return;
    // Scroll only the horizontal workflow container so the chat feed and page stay put.
    const maxScrollLeft = Math.max(0, container.scrollWidth - container.clientWidth);
    if (maxScrollLeft > 0) {
      container.scrollLeft = maxScrollLeft;
    }
  }, [steps.length, lastStepId]);

  if (!steps.length) return null;

  return (
    <div
      className="@container flex w-full min-w-0 shrink-0 flex-nowrap items-center justify-between gap-2.5 border-b border-border bg-surface-2/85 px-4 py-1.5 sm:px-5"
      role="region"
      aria-label={t("chat.workflow.ariaLabel")}
    >
      <div
        ref={stripRef}
        className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto overflow-y-hidden whitespace-nowrap py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <span className="mr-1 shrink-0 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wide text-muted">
          {t("chat.workflow.label")}
        </span>
        {steps.map((step, index) => (
          <div key={step.id} className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => onJumpToMessage(step.messageId)}
              onFocus={(event) => {
                if (stripRef.current) {
                  revealInlineNearest(stripRef.current, event.currentTarget);
                }
              }}
              aria-label={t("chat.workflow.jumpToStep", { seq: step.seq, name: step.label })}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-brand motion-safe:transition-colors ${STEP_TONES[step.status]}`}
            >
              <StepStatusIcon status={step.status} />
              {step.authorKind === "agent" && step.executor ? (
                <TeamAgentIcon executor={step.executor} fallback={step.label} size={13} />
              ) : null}
              <span className="max-w-32 truncate">{step.label}</span>
              <span className="shrink-0 whitespace-nowrap text-[10.5px] opacity-80">
                {t(`chat.workflow.${step.kind}`)}
              </span>
            </button>
            {index < steps.length - 1 ? (
              <ArrowRight size={11} aria-hidden="true" className="shrink-0 text-muted/60" />
            ) : null}
          </div>
        ))}
      </div>

      {activeCount > 0 || handoffCount > 0 ? (
        <div className="hidden shrink-0 flex-nowrap items-center gap-1.5 whitespace-nowrap @3xl:flex">
          {activeCount > 0 ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-brand/30 bg-brand/10 px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-brand">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand motion-safe:animate-pulse"
              />
              {t("chat.workflow.activeCount", { count: activeCount })}
            </span>
          ) : null}
          {handoffCount > 0 ? (
            <span className="inline-flex shrink-0 items-center rounded-full border border-violet-500/25 bg-violet-500/10 px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-violet-700 dark:text-violet-300">
              {t("chat.workflow.handoffCount", { count: handoffCount })}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
