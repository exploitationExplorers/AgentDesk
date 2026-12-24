import { TeamChatWorkflowStages as stages, type TeamChatWorkflow } from "@agentdesk/shared";
import { useId } from "react";
import { useTranslation } from "react-i18next";

export function TeamChatCollaborationOption({
  enabled,
  setEnabled,
  sending,
}: {
  enabled: boolean;
  setEnabled: (value: boolean) => void;
  sending: boolean;
}) {
  const { t } = useTranslation("team");
  const hintId = useId();
  return (
    <div className="basis-full text-xs text-fg">
      <label className="inline-flex cursor-pointer items-center gap-2">
        <input
          className="size-4 accent-brand"
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          disabled={sending}
          aria-describedby={enabled ? hintId : undefined}
        />
        {t("collab.enable")}
      </label>
      {enabled && (
        <p id={hintId} className="mt-1 text-xs text-muted">
          {t("collab.hint")}
        </p>
      )}
    </div>
  );
}
const tone = {
  active: "text-brand",
  completed: "text-fg",
  cancelled: "text-muted",
  failed: "text-danger",
  expired: "text-muted",
} as const;

interface CollaborationProps {
  workflow: TeamChatWorkflow;
  canManage: boolean;
  jump: (id: string) => void;
  cancel: () => void;
  cancelling: boolean;
}

export function TeamChatCollaboration({
  workflow,
  canManage,
  jump,
  cancel,
  cancelling,
}: CollaborationProps) {
  const { t } = useTranslation("team");
  const st = workflow.status;
  const ids = stages.map(
    (stage) => workflow.steps.find((step) => step.stage === stage)?.replyMessageId,
  );
  const cur = st === "active" ? workflow.steps.length - 1 : -1;
  const b = "rounded-lg border border-border px-2 py-0.5";
  return (
    <section
      aria-label={t("collab.title")}
      className="mt-2 rounded-xl border border-border bg-surface p-3 text-sm text-fg"
    >
      <div className="flex flex-wrap items-center gap-2">
        <strong>{t("collab.title")}</strong>
        <span role="status" className={`text-xs ${tone[st]}`}>
          {t(`collab.${st}`)}
        </span>
        {canManage && st === "active" && (
          <button
            type="button"
            onClick={cancel}
            disabled={cancelling}
            aria-busy={cancelling}
            className={`ml-auto ${b} text-xs text-danger disabled:opacity-50`}
          >
            {t("collab.stop")}
          </button>
        )}
      </div>
      <ol className="mt-2 flex flex-wrap gap-2 text-xs">
        {stages.map((s, i) => {
          const id = ids[i],
            on = cur === i,
            txt = `${i + 1}. ${t(`collab.${s}`)}`;
          return (
            <li key={s} aria-current={on ? "step" : undefined}>
              {id ? (
                <button
                  type="button"
                  onClick={() => jump(id)}
                  aria-label={t("collab.jump", { stage: t(`collab.${s}`) })}
                  className={`${b} text-brand underline`}
                >
                  ✓ {txt}
                </button>
              ) : (
                <span
                  className={`inline-block ${b} ${on ? "font-medium text-brand" : "text-muted"}`}
                >
                  {on && <span aria-hidden="true">● </span>}
                  {txt}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {workflow.reason && (
        <p className="mt-2 text-xs text-muted">{t(`collab.reason.${workflow.reason}`)}</p>
      )}
    </section>
  );
}
