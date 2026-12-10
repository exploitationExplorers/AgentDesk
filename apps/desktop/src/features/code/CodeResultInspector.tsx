import { useMemo } from "react";
import {
  ArrowRight,
  FileCode2,
  GitCompareArrows,
  PanelRightClose,
  PanelRightOpen,
  Terminal,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@agentdesk/ui";
import { TOOL_LABELS } from "../../lib/agents";
import { type CodeChange, type CodeStep, outputText, stepHint } from "./activity";
import type { CodeSource } from "./api";
import { ArtifactWorkspace } from "./ArtifactWorkspace";
import { DiffView } from "./DiffView";

export type CodeInspectorTab = "diff" | "output" | "artifacts";

function getFileName(path: string): string {
  return path.replace(/\\/g, "/").split("/").at(-1) ?? path;
}

export function CodeResultInspector({
  taskId,
  source,
  changes,
  change,
  step,
  tab,
  inspectorCollapsed,
  onTabChange,
  onCollapsedChange,
  onSelectChange,
}: {
  taskId: string;
  source: CodeSource;
  changes: readonly CodeChange[];
  change: CodeChange | undefined;
  step: CodeStep | undefined;
  tab: CodeInspectorTab;
  inspectorCollapsed: boolean;
  onTabChange: (tab: CodeInspectorTab) => void;
  onCollapsedChange: (collapsed: boolean) => void;
  onSelectChange: (changeKey: string) => void;
}) {
  const { t, i18n } = useTranslation("code");
  const timeFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(i18n.resolvedLanguage, {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }),
    [i18n.resolvedLanguage],
  );
  const formatChangeTime = (date: string) => {
    const timestamp = new Date(date);
    return Number.isNaN(timestamp.getTime()) ? date : timeFormatter.format(timestamp);
  };
  const summary = useMemo(() => {
    const changedPaths = new Set<string>();
    let additions = 0;
    let deletions = 0;
    for (const { change: fileChange } of changes) {
      changedPaths.add(fileChange.path);
      additions += fileChange.additions;
      deletions += fileChange.deletions;
    }
    return { fileCount: changedPaths.size, additions, deletions };
  }, [changes]);
  return (
    <>
      {inspectorCollapsed ? (
        <div className="ad-code-inspector-rail">
          <button
            type="button"
            className="ad-code-inspector-restore"
            aria-label={t("inspector.restoreInspector")}
            aria-expanded={false}
            aria-controls="code-inspector"
            title={t("inspector.expandResults")}
            onClick={() => onCollapsedChange(false)}
          >
            <PanelRightOpen size={16} />
            <span>{t("inspector.results")}</span>
            {summary.fileCount > 0 ? <b>{summary.fileCount}</b> : null}
          </button>
        </div>
      ) : null}
      <section
        id="code-inspector"
        hidden={inspectorCollapsed}
        className="ad-code-inspector"
        aria-label={t("inspector.label")}
      >
        <div className="ad-code-inspector-toolbar">
          <div className="flex items-center gap-1 py-2">
            <button
              type="button"
              onClick={() => onTabChange("diff")}
              className={cn("ad-code-inspector-tab", tab === "diff" && "is-active")}
            >
              <GitCompareArrows className="h-3.5 w-3.5" />
              <span>{t("inspector.fileChanges")}</span>
              <span className="rounded-full bg-surface-2 px-1.5 py-0.5 font-mono text-[10px]">
                {summary.fileCount}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onTabChange("output")}
              className={cn("ad-code-inspector-tab", tab === "output" && "is-active")}
            >
              <Terminal className="h-3.5 w-3.5" />
              <span>{t("inspector.toolOutput")}</span>
            </button>
            <button
              type="button"
              onClick={() => onTabChange("artifacts")}
              className={cn("ad-code-inspector-tab", tab === "artifacts" && "is-active")}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              <span>{t("inspector.artifacts")}</span>
            </button>
          </div>
          <div className="ml-auto flex items-center gap-1.5 font-mono text-[11px]">
            <span className="rounded-md bg-success/12 px-1.5 py-0.5 text-success">
              +{summary.additions}
            </span>
            <span className="rounded-md bg-danger/12 px-1.5 py-0.5 text-danger">
              −{summary.deletions}
            </span>
          </div>
          <button
            type="button"
            className="ad-code-panel-toggle ad-code-panel-close"
            aria-label={t("inspector.collapseRightPanel")}
            aria-expanded={true}
            aria-controls="code-inspector"
            title={t("inspector.collapseResults")}
            onClick={() => onCollapsedChange(true)}
          >
            <PanelRightClose size={15} />
            <span>{t("inspector.collapse")}</span>
          </button>
        </div>
        {tab === "artifacts" ? (
          <ArtifactWorkspace taskId={taskId} source={source} />
        ) : tab === "diff" ? (
          change ? (
            <>
              <div className="max-h-40 shrink-0 overflow-y-auto border-b p-2">
                {changes.map((item) => (
                  <button
                    type="button"
                    key={item.key}
                    onClick={() => onSelectChange(item.key)}
                    title={item.change.path}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs",
                      change.key === item.key ? "bg-surface-2" : "text-muted hover:bg-surface-2/50",
                    )}
                  >
                    <FileCode2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    <span className="truncate font-mono">{getFileName(item.change.path)}</span>
                    <span className="ml-auto shrink-0 font-mono text-[10px] text-subtle">
                      {formatChangeTime(item.createdAt)}
                    </span>
                    <span className="text-success">+{item.change.additions}</span>
                    <span className="text-danger">−{item.change.deletions}</span>
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 border-b px-4 py-3">
                <span
                  className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted"
                  title={change.change.path}
                >
                  {change.change.path}
                </span>
                <span className="shrink-0 rounded bg-success/10 px-2 py-0.5 text-[10px] text-success">
                  {change.change.operation === "create"
                    ? t("inspector.created")
                    : t("inspector.written")}
                </span>
              </div>
              <DiffView change={change.change} />
              <p className="border-t px-4 py-2 text-[10px] text-subtle">
                {t("inspector.diffSummary")}
              </p>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="mb-4 rounded-2xl border border-dashed p-5 text-subtle">
                <GitCompareArrows className="h-7 w-7" />
              </div>
              <p className="text-sm font-medium">{t("inspector.emptyDiffTitle")}</p>
              <p className="mt-2 max-w-60 text-xs leading-6 text-subtle">
                {t("inspector.emptyDiffDescription")}
              </p>
              <div className="mt-6 flex gap-3 font-mono text-[11px] text-subtle">
                <span>{t("inspector.read")}</span>
                <ArrowRight className="h-3.5 w-3.5" />
                <span>{t("inspector.edit")}</span>
                <ArrowRight className="h-3.5 w-3.5" />
                <span>{t("inspector.verify")}</span>
              </div>
            </div>
          )
        ) : step ? (
          <>
            <div className="border-b px-4 py-3">
              <p className="text-xs font-medium">{TOOL_LABELS[step.name] ?? step.name}</p>
              <p className="mt-1 break-all font-mono text-[11px] text-subtle">{stepHint(step)}</p>
            </div>
            <pre
              className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-xs leading-6"
              data-testid="tool-output"
            >
              {step.output ||
                outputText(step.result) ||
                (step.status === "running"
                  ? t("inspector.waitingForOutput")
                  : t("inspector.noStepOutput"))}
            </pre>
            <details className="border-t p-3 text-xs text-muted">
              <summary className="cursor-pointer">{t("inspector.callArguments")}</summary>
              <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap text-[11px]">
                {outputText(step.args)}
              </pre>
            </details>
          </>
        ) : (
          <div className="grid flex-1 place-items-center p-8 text-xs text-subtle">
            {t("inspector.emptyOutput")}
          </div>
        )}
      </section>
    </>
  );
}
