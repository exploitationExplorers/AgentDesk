import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FileText, Upload, X } from "lucide-react";
import type { MemoryDocumentCandidate, MemoryDocumentDecision } from "@agentdesk/shared";
import { MemoryDocumentCandidateCard } from "./MemoryDocumentCandidateCard";
import { useMemoryDocuments } from "./use-memory-documents";

interface MemoryDocumentReviewPanelProps {
  onClose: () => void;
}

const MAX_CONTENT_LEN = 100_000;

function formatShortTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function MemoryDocumentReviewPanel({ onClose }: MemoryDocumentReviewPanelProps) {
  const { t } = useTranslation("settings");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lineRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const [selectedDocId, setSelectedDocId] = useState<string>();
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [fileError, setFileError] = useState<string>();
  const [staleNotice, setStaleNotice] = useState(false);
  const [highlightedLine, setHighlightedLine] = useState<number>();

  const { documentsQuery, reviewQuery, activeDocId, importMutation, decisionMutation } =
    useMemoryDocuments({
      selectedDocId,
      onImported: (review) => {
        setSelectedDocId(review.id);
        setTitle("");
        setContent("");
        setFileError(undefined);
        setHighlightedLine(undefined);
      },
      onStaleRefresh: setStaleNotice,
    });

  const documents = documentsQuery.data ?? [];
  const review = reviewQuery.data;

  const { aliases, relations, decidedItems, citedLines, lines } = useMemo(() => {
    const all = review?.candidates ?? [];
    const aliasList = all.filter((c) => c.kind === "alias");
    const relList = all.filter((c) => c.kind === "relation");
    const decided = all
      .filter((c) => c.decision !== null)
      .sort((a, b) => Date.parse(b.decision!.decidedAt) - Date.parse(a.decision!.decidedAt));
    const cited = new Set(all.map((c) => c.line));
    const textLines = review ? review.content.split(/\r?\n/) : [];
    return {
      aliases: aliasList,
      relations: relList,
      decidedItems: decided,
      citedLines: cited,
      lines: textLines,
    };
  }, [review]);

  const tooLong = content.length > MAX_CONTENT_LEN;
  const canImport = Boolean(
    title.trim() && content.trim() && !tooLong && !importMutation.isPending,
  );

  function jumpToLine(line: number) {
    setHighlightedLine(line);
    lineRefs.current.get(line)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function handleFileSelect(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!/\.(md|txt)$/i.test(file.name)) {
      setFileError(t("memoryOs.documents.invalidFileType"));
      return;
    }
    const text = await file.text();
    if (text.length > MAX_CONTENT_LEN) {
      setFileError(t("memoryOs.documents.fileTooLarge"));
      return;
    }
    setFileError(undefined);
    setContent(text);
    if (!title.trim()) {
      setTitle(file.name.replace(/\.(md|txt)$/i, "").slice(0, 160));
    }
  }

  function handleDecide(
    candidate: MemoryDocumentCandidate,
    action: MemoryDocumentDecision["action"],
  ) {
    if (!review || decisionMutation.isPending) return;
    setHighlightedLine(candidate.line);
    decisionMutation.mutate({
      documentId: review.id,
      candidateId: candidate.id,
      revision: candidate.revision,
      action,
    });
  }

  return (
    <section
      data-testid="memory-document-review-panel"
      className="space-y-4 rounded-2xl border border-brand/30 bg-surface-2/45 p-4 text-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border pb-3">
        <div className="min-w-0">
          <h4 className="flex items-center gap-1.5 text-sm font-semibold text-fg">
            <FileText size={15} className="shrink-0 text-brand" />
            <span>{t("memoryOs.documents.title")}</span>
          </h4>
          <p className="mt-0.5 text-[11.5px] text-muted">{t("memoryOs.documents.subtitle")}</p>
        </div>
        <button
          type="button"
          aria-label={t("memoryOs.documents.closeAction")}
          onClick={onClose}
          className="rounded-lg border border-border bg-surface p-1 text-muted hover:bg-surface-2 hover:text-fg"
        >
          <X size={14} />
        </button>
      </div>

      {/* Paste or load local .md/.txt document */}
      <div className="space-y-2 rounded-xl border border-border bg-surface/80 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-fg">{t("memoryOs.documents.importHeading")}</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setTitle(t("memoryOs.documents.sampleTitle"));
                setContent(t("memoryOs.documents.sampleContent"));
                setFileError(undefined);
              }}
              className="rounded-lg border border-border bg-surface-2/70 px-2 py-1 text-[11px] text-muted hover:text-fg"
            >
              {t("memoryOs.documents.fillSample")}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".md,.txt,text/markdown,text/plain"
              className="hidden"
              onChange={(event) => void handleFileSelect(event)}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-2/70 px-2 py-1 text-[11px] text-fg hover:bg-surface-2"
            >
              <Upload size={12} />
              {t("memoryOs.documents.uploadFile")}
            </button>
          </div>
        </div>

        <input
          data-testid="memory-doc-title"
          aria-label={t("memoryOs.documents.titlePlaceholder")}
          placeholder={t("memoryOs.documents.titlePlaceholder")}
          maxLength={160}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-fg"
        />
        <textarea
          data-testid="memory-doc-content"
          aria-label={t("memoryOs.documents.contentPlaceholder")}
          placeholder={t("memoryOs.documents.contentPlaceholder")}
          rows={4}
          value={content}
          onChange={(event) => {
            setContent(event.target.value);
            setFileError(undefined);
          }}
          className="w-full resize-y rounded-lg border border-border bg-surface px-2.5 py-1.5 font-mono text-xs leading-5 break-words text-fg"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-muted">{t("memoryOs.documents.formatHint")}</span>
          <button
            type="button"
            data-testid="memory-doc-import"
            disabled={!canImport}
            onClick={() => importMutation.mutate({ title: title.trim(), content })}
            className="shrink-0 rounded-lg bg-brand px-3 py-1.5 font-semibold text-white disabled:opacity-45"
          >
            {t(
              importMutation.isPending
                ? "memoryOs.documents.importing"
                : "memoryOs.documents.importAction",
            )}
          </button>
        </div>

        {(fileError || tooLong) && (
          <p role="alert" className="text-[11px] text-danger">
            {fileError ?? t("memoryOs.documents.fileTooLarge")}
          </p>
        )}
      </div>

      {/* Status alerts */}
      {staleNotice && (
        <p
          role="status"
          className="rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-[11.5px] text-fg"
        >
          {t("memoryOs.documents.staleRefreshed")}
        </p>
      )}
      {(documentsQuery.isError ||
        reviewQuery.isError ||
        importMutation.isError ||
        (decisionMutation.isError && !staleNotice)) && (
        <p role="alert" className="text-[11.5px] text-danger">
          {t("memoryOs.documents.error")}
        </p>
      )}

      {/* Document history selector */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-muted">
          <span>{t("memoryOs.documents.historyListTitle", { count: documents.length })}</span>
        </div>
        {documents.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-3 py-2 text-[11px] text-muted">
            {t("memoryOs.documents.emptyList")}
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {documents.map((doc) => {
              const selected = doc.id === activeDocId;
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => {
                    setSelectedDocId(doc.id);
                    setHighlightedLine(undefined);
                    setStaleNotice(false);
                  }}
                  className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] transition-colors ${
                    selected
                      ? "border-brand bg-brand/15 font-medium text-brand"
                      : "border-border bg-surface text-muted hover:text-fg"
                  }`}
                >
                  <span className="max-w-44 truncate">{doc.title}</span>
                  <span className="font-mono text-[10px]">
                    {doc.pending}/{doc.total}
                  </span>
                  <span className="hidden font-mono text-[10px] opacity-75 sm:inline">
                    {formatShortTime(doc.createdAt)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Selected Document Split Workbench */}
      {review && (
        <div className="grid gap-3 lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1.28fr)]">
          {/* Left: Line-Numbered Evidence Viewer */}
          <div className="min-w-0 overflow-hidden rounded-xl border border-border bg-[#070a14] text-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-3 py-2 text-[11px] text-slate-400">
              <span className="truncate font-medium text-slate-100">{review.title}</span>
              <span className="font-mono text-[10px]">
                {t("memoryOs.documents.pendingSummary", {
                  pending: review.pending,
                  total: review.total,
                })}
              </span>
            </div>
            <div className="max-h-96 overflow-y-auto py-1.5 font-mono text-[11.5px]">
              {lines.map((lineText, idx) => {
                const lineNo = idx + 1;
                const isHi = highlightedLine === lineNo;
                const isCited = citedLines.has(lineNo);
                return (
                  <div
                    key={lineNo}
                    ref={(el) => {
                      if (el) lineRefs.current.set(lineNo, el);
                      else lineRefs.current.delete(lineNo);
                    }}
                    className={`grid grid-cols-[40px_minmax(0,1fr)] gap-2 border-l-2 px-2.5 py-0.5 leading-5 ${
                      isHi
                        ? "border-amber-400 bg-amber-400/15 text-white"
                        : isCited
                          ? "border-cyan-400/40 bg-cyan-400/[0.05]"
                          : "border-transparent"
                    }`}
                  >
                    <span className="text-right text-[10.5px] text-slate-500 select-none">
                      L{String(lineNo).padStart(2, "0")}
                    </span>
                    <span className="whitespace-pre-wrap break-words">{lineText || " "}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Candidates (Aliases first, then Relations/Conflicts) */}
          <div className="min-w-0 space-y-3">
            {review.candidates.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border p-4 text-center text-[11.5px] text-muted">
                {t("memoryOs.documents.noCandidates")}
              </p>
            ) : (
              <>
                {aliases.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold text-muted">
                      {t("memoryOs.documents.aliasSection", { count: aliases.length })}
                    </div>
                    {aliases.map((candidate) => (
                      <MemoryDocumentCandidateCard
                        key={candidate.id}
                        candidate={candidate}
                        highlighted={highlightedLine === candidate.line}
                        busy={decisionMutation.isPending}
                        onJumpLine={jumpToLine}
                        onDecide={handleDecide}
                      />
                    ))}
                  </div>
                )}

                {relations.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold text-muted">
                      {t("memoryOs.documents.relationSection", { count: relations.length })}
                    </div>
                    {relations.map((candidate) => (
                      <MemoryDocumentCandidateCard
                        key={candidate.id}
                        candidate={candidate}
                        highlighted={highlightedLine === candidate.line}
                        busy={decisionMutation.isPending}
                        onJumpLine={jumpToLine}
                        onDecide={handleDecide}
                      />
                    ))}
                  </div>
                )}
              </>
            )}

            {/* Recorded Decisions Log */}
            {decidedItems.length > 0 && (
              <div className="space-y-1.5 rounded-xl border border-border bg-surface/75 p-2.5">
                <div className="text-[11px] font-semibold text-muted">
                  {t("memoryOs.documents.auditLogTitle", { count: decidedItems.length })}
                </div>
                <ul className="space-y-1">
                  {decidedItems.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-surface-2/40 px-2 py-1 text-[11px]"
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="font-medium text-fg">
                          {t(`memoryOs.documents.decisions.${item.decision!.action}`)}
                        </span>
                        <button
                          type="button"
                          onClick={() => jumpToLine(item.line)}
                          className="font-mono text-[10px] text-brand hover:underline"
                        >
                          L{String(item.line).padStart(2, "0")}
                        </button>
                        <span className="truncate text-muted">
                          {item.kind === "alias"
                            ? `${item.object} → ${item.subject}`
                            : `${item.subject} → ${item.predicate} → ${item.object}`}
                        </span>
                      </div>
                      <span className="font-mono text-[10px] text-subtle">
                        {formatShortTime(item.decision!.decidedAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
