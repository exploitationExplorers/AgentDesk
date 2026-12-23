import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Paperclip, Search, Sparkles } from "lucide-react";
import type { MemoryBriefResult, MemoryGraphNodeKind } from "@agentdesk/shared";
import { MemoryBriefCard } from "./MemoryBriefCard";
import { toAsOfIso } from "./memory-os-schemas";

interface MemoryCaptureAndRecallProps {
  recalling: boolean;
  onQueryChange: () => void;
  onRecall: (input: { query: string; useLibrarianModel: boolean }) => void;
  brief?: MemoryBriefResult;
  anchoring: boolean;
  readOnly?: boolean;
  onAnchor: (input: {
    kind: MemoryGraphNodeKind;
    title: string;
    content: string;
    triggerPhrase?: string;
    validFrom?: string;
  }) => Promise<unknown>;
}

const CAPTURE_KINDS: readonly MemoryGraphNodeKind[] = [
  "preference",
  "habit",
  "decision",
  "milestone",
  "trigger",
  "entity",
];

function formatMaxLocalDateTime(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

export function MemoryCaptureAndRecall({
  recalling,
  onQueryChange,
  onRecall,
  brief,
  anchoring,
  readOnly = false,
  onAnchor,
}: MemoryCaptureAndRecallProps) {
  const { t } = useTranslation("settings");
  const [queryText, setQueryText] = useState("");
  const [recallConsent, setRecallConsent] = useState(false);
  const [captureTitle, setCaptureTitle] = useState("");
  const [captureContent, setCaptureContent] = useState("");
  const [captureKind, setCaptureKind] = useState<MemoryGraphNodeKind>("preference");
  const [captureTrigger, setCaptureTrigger] = useState("");
  const [captureValidFrom, setCaptureValidFrom] = useState("");

  const isDecisionKind = captureKind === "decision";
  const decisionValidFromIso = isDecisionKind ? toAsOfIso(captureValidFrom) : null;
  const validFromInFuture = Boolean(
    decisionValidFromIso && Date.parse(decisionValidFromIso) > Date.now(),
  );

  function submitRecall() {
    const trimmed = queryText.trim();
    if (!trimmed || readOnly || recalling) return;
    const useLibrarianModel = recallConsent;
    setRecallConsent(false);
    onRecall({ query: trimmed, useLibrarianModel });
  }

  async function submitAnchor() {
    if (readOnly || anchoring || !captureTitle.trim() || !captureContent.trim()) return;
    const validFromIso = isDecisionKind ? toAsOfIso(captureValidFrom) : null;
    if (validFromIso && Date.parse(validFromIso) > Date.now()) return;
    try {
      await onAnchor({
        kind: captureKind,
        title: captureTitle.trim(),
        content: captureContent.trim(),
        ...(captureTrigger.trim() ? { triggerPhrase: captureTrigger.trim() } : {}),
        ...(validFromIso ? { validFrom: validFromIso } : {}),
      });
      setCaptureTitle("");
      setCaptureContent("");
      setCaptureTrigger("");
      setCaptureValidFrom("");
      setRecallConsent(false);
    } catch {
      // Mutation error is surfaced by the parent studio error banner.
    }
  }

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {/* Decoupled Memory Librarian Recall */}
      <div className="min-w-0 space-y-2.5 rounded-xl border border-border bg-surface-2/40 p-3.5 text-xs">
        <div className="flex items-center gap-1.5 font-semibold text-fg">
          <Sparkles size={14} className="text-brand" />
          {t("memoryOs.librarianTitle")}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <textarea
            rows={2}
            aria-label={t("memoryOs.librarianTitle")}
            value={queryText}
            placeholder={t("memoryOs.librarianPlaceholder")}
            onChange={(event) => {
              setQueryText(event.target.value);
              setRecallConsent(false);
              onQueryChange();
            }}
            className="min-w-0 flex-1 resize-y rounded-lg border border-border bg-surface px-3 py-1.5 text-xs leading-5 break-words text-fg"
          />
          <button
            type="button"
            disabled={readOnly || !queryText.trim() || recalling}
            onClick={submitRecall}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 font-semibold text-white disabled:opacity-50"
          >
            <Search size={13} />
            {t("memoryOs.recallAction")}
          </button>
        </div>
        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border/75 bg-surface/65 p-2 text-[11px] text-muted">
          <input
            type="checkbox"
            data-testid="memory-recall-consent"
            disabled={readOnly || recalling}
            checked={recallConsent}
            onChange={(event) => setRecallConsent(event.target.checked)}
            className="mt-0.5 shrink-0 accent-brand"
          />
          <span className="break-words">{t("memoryOs.recallModelConsent")}</span>
        </label>
        {brief && <MemoryBriefCard brief={brief} />}
      </div>

      {/* Quick Anchor / Secret Trigger Capture */}
      <div className="space-y-2.5 rounded-xl border border-border bg-surface-2/40 p-3.5 text-xs">
        <div className="flex items-center gap-1.5 font-semibold text-fg">
          <Paperclip size={14} className="text-brand" />
          {t("memoryOs.captureTitle")}
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <input
            aria-label={t("memoryOs.captureName")}
            placeholder={t("memoryOs.captureName")}
            value={captureTitle}
            onChange={(event) => setCaptureTitle(event.target.value)}
            className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-fg"
          />
          <select
            aria-label={t("memoryOs.captureKind")}
            value={captureKind}
            onChange={(event) => {
              setCaptureKind(event.target.value as MemoryGraphNodeKind);
              setCaptureValidFrom("");
            }}
            className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-fg"
          >
            {CAPTURE_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`memoryOs.kinds.${kind}`)}
              </option>
            ))}
          </select>
        </div>
        <input
          aria-label={t("memoryOs.captureContent")}
          placeholder={t("memoryOs.captureContent")}
          value={captureContent}
          onChange={(event) => setCaptureContent(event.target.value)}
          className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-fg"
        />
        {isDecisionKind && (
          <div className="space-y-1">
            <label className="flex flex-col gap-1 text-[11px] text-muted sm:flex-row sm:items-center">
              <span className="shrink-0">{t("memoryOs.captureValidFrom")}</span>
              <input
                type="datetime-local"
                data-testid="memory-valid-from"
                aria-label={t("memoryOs.captureValidFrom")}
                max={formatMaxLocalDateTime()}
                value={captureValidFrom}
                onChange={(event) => setCaptureValidFrom(event.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-2.5 py-1 font-mono text-[11px] text-fg"
              />
            </label>
            {validFromInFuture && (
              <p role="alert" className="text-[11px] text-danger">
                {t("memoryOs.captureValidFromFutureError")}
              </p>
            )}
          </div>
        )}
        <div className="flex gap-2">
          <input
            aria-label={t("memoryOs.captureTrigger")}
            placeholder={t("memoryOs.captureTrigger")}
            value={captureTrigger}
            onChange={(event) => setCaptureTrigger(event.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-2.5 py-1.5 font-mono text-xs text-fg"
          />
          <button
            type="button"
            disabled={
              readOnly ||
              !captureTitle.trim() ||
              !captureContent.trim() ||
              anchoring ||
              validFromInFuture
            }
            onClick={() => void submitAnchor()}
            className="shrink-0 rounded-lg border border-border bg-surface px-3 py-1.5 font-semibold text-fg hover:bg-surface-2 disabled:opacity-45"
          >
            {t("memoryOs.captureAction")}
          </button>
        </div>
      </div>
    </div>
  );
}
