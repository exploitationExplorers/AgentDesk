import { useId } from "react";
import type { TeamChatKnowledgeMode } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";
import { TeamModal } from "./TeamModal";

type Mode = "" | TeamChatKnowledgeMode;

interface Props {
  mode: Mode;
  change: (mode: Mode) => void;
  allowed: boolean;
  target: string;
  sending: boolean;
  writable: boolean;
  confirming: boolean;
  cancel: () => void;
  confirm: () => void;
  failed: boolean;
}

const fCls = "focus-visible:outline focus-visible:outline-2 disabled:opacity-50";
const bCls = `rounded border bg-surface px-3 py-1.5 font-medium ${fCls}`;

export function TeamChatKnowledgeOption({
  mode,
  change,
  allowed,
  target,
  sending,
  writable,
  confirming,
  cancel,
  confirm,
  failed,
}: Props) {
  const { t } = useTranslation("team");
  const id = useId();
  const locked = !allowed || sending;
  const desc =
    [!allowed && `${id}-d`, !confirming && failed && `${id}-f`].filter(Boolean).join(" ") ||
    undefined;
  const label = t("chatKnowledge.label");
  const opts = {
    "": t("chatKnowledge.off"),
    index: t("chatKnowledge.index"),
    summary: t("chatKnowledge.summary"),
  };
  const close = () => {
    if (!sending) cancel();
  };

  const modal = confirming ? (
    <TeamModal title={t("chatKnowledge.title")} close={close}>
      <div className="max-w-full space-y-3 break-words text-xs text-fg">
        <div className="space-y-1 rounded border border-border bg-surface p-3">
          <p className="font-medium">{t("chatKnowledge.target", { name: target })}</p>
          <p className="flex flex-wrap gap-x-1.5">
            <span className="text-muted">{label}</span>
            <span className="font-medium text-brand">{opts[mode]}</span>
          </p>
        </div>
        <p className="text-muted">{t("chatKnowledge.warning")}</p>
        {!allowed && (
          <p role="alert" className="text-danger">
            {t("chatKnowledge.denied")}
          </p>
        )}
        {failed && (
          <p role="alert" className="rounded border border-current bg-surface p-2 text-danger">
            {t("chatKnowledge.failed")}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={close}
            disabled={sending}
            className={`${bCls} border-border text-fg`}
          >
            {t("chatKnowledge.cancel")}
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={!writable || locked || !mode}
            aria-busy={sending}
            className={`${bCls} border-current text-brand`}
          >
            {t("chatKnowledge.confirm")}
          </button>
        </div>
      </div>
    </TeamModal>
  ) : null;

  return (
    <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2 text-xs text-fg">
      <label htmlFor={id} className="shrink-0 font-medium text-muted">
        {label}
      </label>
      <select
        id={id}
        value={allowed ? mode : ""}
        disabled={locked}
        aria-describedby={desc}
        aria-invalid={failed || undefined}
        onChange={(e) => {
          const v = e.target.value;
          if (!locked) change(v === "index" || v === "summary" ? v : "");
        }}
        className={`max-w-full min-w-0 rounded border border-border bg-surface px-2 py-1 text-fg ${fCls}`}
      >
        <option value="">{opts[""]}</option>
        <option value="index">{opts.index}</option>
        <option value="summary">{opts.summary}</option>
      </select>
      {!allowed && (
        <p id={`${id}-d`} role="status" className="max-w-full text-muted">
          {t("chatKnowledge.denied")}
        </p>
      )}
      {!confirming && failed && (
        <p id={`${id}-f`} role="alert" className="w-full text-danger">
          {t("chatKnowledge.failed")}
        </p>
      )}
      {modal}
    </div>
  );
}
