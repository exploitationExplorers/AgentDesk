import { lazy, Suspense, type ComponentProps, type ReactNode, type Ref } from "react";
import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@agentdesk/ui";
import { ExecutionProcessView } from "./ExecutionProcessView";

const FlowGraph = lazy(() =>
  import("./FlowGraph").then((module) => ({ default: module.FlowGraph })),
);

export type CodeTimelineView = "timeline" | "flow";

export function CodeExecutionPane({
  timelineView,
  onTimelineViewChange,
  inspectorCollapsed,
  onInspectorCollapsedChange,
  inspectorToggle,
  execution,
  footer,
}: {
  timelineView: CodeTimelineView;
  onTimelineViewChange: (view: CodeTimelineView) => void;
  inspectorCollapsed: boolean;
  onInspectorCollapsedChange: (collapsed: boolean) => void;
  inspectorToggle: Ref<HTMLButtonElement>;
  execution: ComponentProps<typeof ExecutionProcessView>;
  footer: ReactNode;
}) {
  const { t } = useTranslation("code");
  const inspectorToggleLabel = t(
    inspectorCollapsed ? "inspector.expandResults" : "inspector.collapseResults",
  );
  return (
    <section
      className="flex min-h-0 min-w-0 flex-col border-r"
      aria-label={t("execution.timelineLabel")}
    >
      <Tabs
        value={timelineView}
        onValueChange={(value) => {
          if (value === "timeline" || value === "flow") onTimelineViewChange(value);
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="ad-code-execution-toolbar">
          <TabsList className="w-auto">
            <TabsTrigger value="timeline">{t("execution.timeline")}</TabsTrigger>
            <TabsTrigger value="flow">{t("execution.flow")}</TabsTrigger>
          </TabsList>
          <button
            ref={inspectorToggle}
            type="button"
            className="ad-code-panel-toggle"
            aria-label={inspectorToggleLabel}
            aria-expanded={!inspectorCollapsed}
            aria-controls="code-inspector"
            title={inspectorToggleLabel}
            onClick={() => onInspectorCollapsedChange(!inspectorCollapsed)}
          >
            {inspectorCollapsed ? <PanelRightOpen size={15} /> : <PanelRightClose size={15} />}
            <span>{t("execution.results")}</span>
          </button>
        </div>
        <TabsContent value="timeline" className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-3">
          <ExecutionProcessView {...execution} />
        </TabsContent>
        <TabsContent value="flow" className="relative min-h-0 flex-1 pt-2">
          {timelineView === "flow" && (
            <Suspense
              fallback={<p className="p-4 text-xs text-muted">{t("execution.loadingFlow")}</p>}
            >
              <FlowGraph
                runsById={execution.session.runsById}
                rootOrder={execution.session.rootOrder}
                selectedRunId={execution.selectedRunId}
                onSelectRun={execution.onSelectRun}
              />
            </Suspense>
          )}
        </TabsContent>
      </Tabs>
      {footer}
    </section>
  );
}
