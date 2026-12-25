import {
  TeamInboxMessage,
  type TeamChatDelivery,
  type TeamMessage,
  type TeamMessageInput,
} from "@agentdesk/shared";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { TeamModal } from "./TeamModal";

interface CorrectionProps {
  message: TeamMessage;
  delivery: TeamChatDelivery;
  label: string;
  writable: boolean;
  correct: (input: TeamMessageInput) => Promise<unknown>;
}

// Automatic listeners reject truncated inbox messages.
const limit = TeamInboxMessage.shape.content.maxLength ?? 4000;

export function TeamChatCorrection({
  message,
  delivery,
  label,
  correct,
  writable,
}: CorrectionProps) {
  const { t } = useTranslation("team");
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const retry = useRef<TeamMessageInput | undefined>(undefined);
  const active = delivery.status === "queued" || delivery.status === "running";
  const { seq } = message;
  const content = text.trim();
  const canSend =
    writable &&
    active &&
    !pending &&
    !!content &&
    content.length <= limit &&
    content !== message.content.trim();
  function openEditor() {
    setText(message.content);
    setFailed(false);
    setOpen(true);
  }
  function close() {
    if (!pending) setOpen(false);
  }
  async function submit() {
    if (!canSend) return;
    if (retry.current?.content !== content) {
      retry.current = {
        requestId: crypto.randomUUID(),
        supersedesMessageId: message.id,
        mentionConnectionIds: [delivery.connectionId],
        mentionIds: [],
        content,
      };
    }
    setPending(true);
    setFailed(false);
    try {
      await correct(retry.current);
      setOpen(false);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      {active && (
        <button
          type="button"
          onClick={openEditor}
          disabled={pending}
          aria-label={t("correction.editAria", { name: label })}
          className="text-xs font-medium text-brand hover:underline"
        >
          {t("correction.edit")}
        </button>
      )}
      {open && (
        <TeamModal title={t("correction.title", { name: label, seq })} close={close}>
          <div className="space-y-3 [overflow-wrap:anywhere]">
            <p className="text-xs text-muted">{t("correction.hint", { name: label })}</p>
            <label className="block text-xs font-medium text-fg">
              {t("correction.content", { limit })}
              <textarea
                rows={5}
                aria-invalid={content.length > limit}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setFailed(false);
                }}
                disabled={pending}
                className="mt-1 block w-full rounded border border-border bg-surface p-2 text-sm text-fg"
              />
            </label>
            {!pending && (!active || failed) && (
              <p role="alert" className="text-xs text-danger">
                {!active ? t("correction.closed") : t("correction.failed")}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <span
                className={`mr-auto text-xs tabular-nums ${content.length > limit ? "text-danger" : "text-muted"}`}
              >
                {content.length} / {limit}
              </span>
              <button
                type="button"
                onClick={close}
                disabled={pending}
                className="rounded border border-border px-3 py-1 text-sm text-muted"
              >
                {t("correction.cancel")}
              </button>
              <button
                type="button"
                onClick={submit}
                disabled={!canSend}
                className="rounded border border-border px-3 py-1 text-sm font-medium text-brand disabled:opacity-50"
              >
                {pending ? t("correction.sending") : t("correction.send")}
              </button>
            </div>
          </div>
        </TeamModal>
      )}
    </>
  );
}
