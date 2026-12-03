import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import type { Run, Task } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";
import { Button } from "@agentdesk/ui";
import { codeApi, type CodeSource } from "./api";
import { CodeApprovalCard } from "./CodeApprovalCard";
import { CodeExecutionPane, type CodeTimelineView } from "./CodeExecutionPane";
import { CodeResultInspector, type CodeInspectorTab } from "./CodeResultInspector";
import { CodeTaskHeader } from "./CodeTaskHeader";
import { CollaborationView } from "./CollaborationView";
import { isActiveCodeTask } from "./code-task-status";
import { useTaskEvents } from "./useTaskEvents";

export function CodeTaskDetail({
  task,
  source,
  onWorkspaceViewChange,
}: {
  task: Task;
  source: CodeSource;
  onWorkspaceViewChange?: (view: "execution" | "collaboration") => void;
}) {
  const { t } = useTranslation("code");
  const client = useQueryClient();
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["code"] });
  };
  const runs = useQuery({
    queryKey: ["code", source, task.id, "runs"],
    queryFn: () => codeApi(source).runs(task.id),
    refetchInterval: 2000,
  });
  const approvals = useQuery({
    queryKey: ["code", source, "approvals"],
    queryFn: codeApi(source).approvals,
    refetchInterval: 1500,
  });
  const { records, activity, runTree, error, historyExpired } = useTaskEvents(source, task);
  const [selectedChange, setSelectedChange] = useState<string | null>(null);
  const [selectedStep, setSelectedStep] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [timelineView, setTimelineView] = useState<CodeTimelineView>("timeline");
  const [workspaceView, setWorkspaceView] = useState<"execution" | "collaboration">("execution");
  const [tab, setTab] = useState<CodeInspectorTab>("diff");
  const [inspectorCollapsed, setInspectorCollapsed] = useState(() => {
    try {
      return localStorage.getItem("agentdesk.code.inspector-collapsed") === "true";
    } catch {
      return false;
    }
  });
  const inspectorToggle = useRef<HTMLButtonElement>(null);
  const toggleInspector = (collapsed: boolean) => {
    setInspectorCollapsed(collapsed);
    try {
      localStorage.setItem("agentdesk.code.inspector-collapsed", String(collapsed));
    } catch {
      // The current layout still works when storage is unavailable.
    }
    if (collapsed) inspectorToggle.current?.focus();
  };
  const [followup, setFollowup] = useState("");
  useEffect(() => {
    onWorkspaceViewChange?.(workspaceView);
    return () => onWorkspaceViewChange?.("execution");
  }, [onWorkspaceViewChange, workspaceView]);
  const change = activity.changes.find((c) => c.key === selectedChange) ?? activity.changes.at(-1);
  const step =
    activity.steps.find((s) => s.key === selectedStep) ??
    activity.steps.filter((s) => s.name === "shell.run").at(-1) ??
    activity.steps.at(-1);
  const currentRun = runs.data?.find((r) => r.id === task.currentRunId);
  const pending = useMemo(
    () =>
      approvals.data?.filter(
        (a) =>
          activity.approvalIds.has(a.id) ||
          (a.payload &&
            typeof a.payload === "object" &&
            "taskId" in a.payload &&
            a.payload.taskId === task.id),
      ) ?? [],
    [approvals.data, activity.approvalIds, task.id],
  );
  const busy = currentRun
    ? ["running", "queued"].includes(currentRun.status)
    : isActiveCodeTask(task);
  const action = useMutation({
    mutationFn: (kind: "cancel" | "review" | "followup") => {
      if (kind === "cancel") return codeApi(source).cancel(task.id);
      if (kind === "review") return codeApi(source).review(task.id);
      const trigger = ["failed", "cancelled"].includes(task.status)
        ? "resume"
        : task.status === "running"
          ? "continue"
          : "followup";
      return codeApi(source).followup(
        task.id,
        followup.trim() || t("execution.defaultFollowup"),
        trigger,
      );
    },
    onSuccess: () => {
      setFollowup("");
      refresh();
    },
  });
  const runList: Run[] = runs.data ?? [];
  const pendingApprovalIds = useMemo(
    () => new Set(pending.map((approval) => approval.id)),
    [pending],
  );
  const selectRun = (runId: string) => {
    setSelectedRunId(runId);
    const last = activity.steps.filter((s) => s.runId === runId).at(-1);
    if (last) {
      setSelectedStep(last.key);
      setTab("output");
    }
  };
  const selectStep = (stepKey: string) => {
    setSelectedStep(stepKey);
    const match = activity.steps.find((item) => item.key === stepKey);
    if (match) setSelectedRunId(match.runId);
    setTab("output");
    toggleInspector(false);
  };
  return (
    <div className="ad-code-detail flex min-h-0 min-w-0 flex-1 flex-col">
      <CodeTaskHeader
        task={task}
        busy={busy}
        pendingApproval={pending.length > 0}
        actionPending={action.isPending}
        workspaceView={workspaceView}
        onToggleWorkspace={() =>
          setWorkspaceView((value) => (value === "collaboration" ? "execution" : "collaboration"))
        }
        onCancel={() => action.mutate("cancel")}
        onReview={() => action.mutate("review")}
      />
      {(error || action.error || runs.error) && (
        <div role="alert" className="border-b bg-danger/5 px-6 py-2 text-xs text-danger">
          {error ?? action.error?.message ?? runs.error?.message}{" "}
          {error && !historyExpired && t("task.syncRetry")}
        </div>
      )}
      {workspaceView === "collaboration" ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {pending.length > 0 ? (
            <div className="space-y-3 px-6 pt-4">
              {pending.map((approval) => (
                <CodeApprovalCard
                  key={approval.id}
                  approval={approval}
                  source={source}
                  refresh={refresh}
                />
              ))}
            </div>
          ) : null}
          {approvals.error ? (
            <p role="alert" className="px-6 pt-4 text-xs text-danger">
              {t("execution.approvalsError", { message: approvals.error.message })}
            </p>
          ) : null}
          <CollaborationView
            task={task}
            source={source}
            runs={runList}
            session={runTree}
            records={records}
            approvals={pending}
            onInspectRun={(runId) => {
              selectRun(runId);
              setWorkspaceView("execution");
            }}
            onInspectChange={(path, runId) => {
              const match = activity.changes.findLast(
                (item) => item.runId === runId && item.change.path === path,
              );
              if (match) setSelectedChange(match.key);
              setTab("diff");
              toggleInspector(false);
              setWorkspaceView("execution");
            }}
            onOpenArtifacts={() => {
              setTab("artifacts");
              toggleInspector(false);
              setWorkspaceView("execution");
            }}
          />
        </div>
      ) : (
        <div className="ad-code-workspace" data-inspector-collapsed={inspectorCollapsed}>
          <CodeExecutionPane
            timelineView={timelineView}
            onTimelineViewChange={setTimelineView}
            inspectorCollapsed={inspectorCollapsed}
            onInspectorCollapsedChange={toggleInspector}
            inspectorToggle={inspectorToggle}
            execution={{
              task,
              runs: runList,
              session: runTree,
              records,
              activity,
              selectedRunId,
              selectedStep,
              outputSelected: tab === "output",
              loading: runs.isLoading,
              approvalsError: approvals.error?.message,
              pendingApprovalIds,
              onSelectRun: selectRun,
              onSelectStep: selectStep,
              approvalsSlot: pending.map((approval) => (
                <div className="mb-1" key={approval.id}>
                  <CodeApprovalCard approval={approval} source={source} refresh={refresh} />
                </div>
              )),
            }}
            footer={
              <>
                {task.purpose === "reference_analysis" && (
                  <p className="border-t p-4 text-xs text-muted">
                    {t("execution.referenceReadOnly")}
                  </p>
                )}
                {task.purpose !== "reference_analysis" &&
                  !["closed", "completed"].includes(task.status) && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        action.mutate("followup");
                      }}
                      className="border-t p-4"
                    >
                      <div className="flex items-center gap-2 rounded-xl border bg-surface p-2">
                        <input
                          aria-label={t("execution.followupLabel")}
                          value={followup}
                          onChange={(e) => setFollowup(e.target.value)}
                          disabled={busy || task.status === "awaiting_plan_approval"}
                          placeholder={
                            busy
                              ? t("execution.runningPlaceholder")
                              : t("execution.followupPlaceholder")
                          }
                          className="min-w-0 flex-1 bg-transparent px-1 text-xs outline-none"
                        />
                        <Button
                          type="submit"
                          size="sm"
                          variant="ghost"
                          disabled={
                            busy || task.status === "awaiting_plan_approval" || action.isPending
                          }
                          aria-label={t("execution.continueTask")}
                        >
                          <ArrowRight className="h-4 w-4" />
                        </Button>
                      </div>
                      <p className="mt-2 text-[10px] text-subtle">{t("execution.recordsSaved")}</p>
                    </form>
                  )}
              </>
            }
          />
          <CodeResultInspector
            taskId={task.id}
            source={source}
            changes={activity.changes}
            change={change}
            step={step}
            tab={tab}
            inspectorCollapsed={inspectorCollapsed}
            onTabChange={setTab}
            onCollapsedChange={toggleInspector}
            onSelectChange={setSelectedChange}
          />
        </div>
      )}
    </div>
  );
}
