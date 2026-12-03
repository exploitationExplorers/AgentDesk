import { lazy, Suspense, useCallback, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowDown, ArrowRight, FileCode2, GitCompareArrows, Plus, Terminal } from "lucide-react";
import type { Task } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";
import { Button, Segmented } from "@agentdesk/ui";
import { AppMark } from "../../components/AppMark";
import { isCliWorkbench } from "../../lib/tauri";
import { toast } from "../../lib/toast";
import { codeRoute } from "../../router";
import { codeApi } from "./api";
import { CodeTaskComposer } from "./CodeTaskComposer";
import { CodeTaskDetail } from "./CodeTaskDetail";
import { CodeTaskRail } from "./CodeTaskRail";
import { ElasticPanelHandle } from "./ElasticPanelHandle";
import "./elastic-panel.css";
import "./code-workspace.css";

const CliTerminal = lazy(() =>
  import("./CliTerminal").then((module) => ({ default: module.CliTerminal })),
);

// Bulk archiving keeps active runs in the task rail.
const CLEARABLE: ReadonlySet<Task["status"]> = new Set([
  "completed",
  "failed",
  "cancelled",
  "awaiting_review",
]);

export function CodePage() {
  const { t } = useTranslation("code");
  const search = codeRoute.useSearch();
  // The CLI workbench already uses the current instance's data directory.
  const cliWorkbench = isCliWorkbench();
  const source = cliWorkbench ? "workbench" : (search.source ?? "workbench");
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [railWidth, setRailWidth] = useState(220);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [railDragging, setRailDragging] = useState(false);
  const preferredRailWidth = useRef(220);
  const railWidthRef = useRef(railWidth);
  railWidthRef.current = railWidth;
  const client = useQueryClient();
  const onWorkspaceViewChange = useCallback((view: "execution" | "collaboration") => {
    if (view === "collaboration") {
      preferredRailWidth.current = railWidthRef.current;
      setRailCollapsed(true);
      return;
    }
    setRailCollapsed(false);
    setRailWidth(preferredRailWidth.current || 220);
  }, []);
  const tasks = useQuery({
    queryKey: ["code", source, "tasks"],
    queryFn: codeApi(source).tasks,
    refetchInterval: 2000,
    retry: false,
    enabled: source !== "cli",
  });
  const sorted = useMemo(
    () =>
      [...(tasks.data ?? [])]
        .filter((task) => task.status !== "closed")
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [tasks.data],
  );
  const clearable = useMemo(() => sorted.filter((task) => CLEARABLE.has(task.status)), [sorted]);
  const clearTasks = useMutation({
    mutationFn: async () => {
      const results = await Promise.allSettled(
        clearable.map((task) => codeApi(source).close(task.id)),
      );
      const closed = results.filter((r) => r.status === "fulfilled").length;
      const failed = results.length - closed;
      return { closed, failed, skipped: sorted.length - clearable.length };
    },
    onSuccess: async ({ closed, failed, skipped }) => {
      const clearedSelected = Boolean(search.task && clearable.some((t) => t.id === search.task));
      await client.invalidateQueries({ queryKey: ["code", source] });
      if (clearedSelected) void navigate({ to: "/code", search: { source } });
      const parts = [t("task.archiveSuccess", { count: closed })];
      if (skipped) parts.push(t("task.archiveSkipped", { count: skipped }));
      if (failed) parts.push(t("task.archiveFailed", { count: failed }));
      toast(parts.join(" · "), { tone: failed ? "warning" : "success" });
    },
    onError: (error: Error) => toast(error.message || t("task.archiveError"), { tone: "danger" }),
  });
  const requestClearTasks = () => {
    if (!clearable.length) {
      toast(t("task.archiveEmpty"), { tone: "info" });
      return;
    }
    if (!window.confirm(t("task.archiveConfirm", { count: clearable.length }))) return;
    clearTasks.mutate();
  };
  const selected =
    sorted.find((t) =>
      search.task ? t.id === search.task : search.c ? t.conversationId === search.c : false,
    ) ?? (!search.task && !search.c ? sorted[0] : undefined);
  const choose = (id: string) => {
    setCreating(false);
    void navigate({ to: "/code", search: { source, task: id } });
  };
  return (
    <div className="flex h-full flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-4 border-b px-6 py-5 lg:pr-28">
        <AppMark alt="AgentDesk" className="h-10 w-10 shrink-0" />
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t("page.title")}</h1>
          <p className="mt-0.5 text-xs text-muted">{t("page.description")}</p>
        </div>
        <div className="ml-auto flex items-center gap-3">
          {cliWorkbench ? (
            <span className="flex items-center gap-1.5 text-xs text-muted">
              <Terminal className="h-3.5 w-3.5" /> {t("page.cliSync")}
            </span>
          ) : (
            <Segmented
              label={t("page.sourceLabel")}
              value={source}
              options={[
                { value: "workbench", label: t("page.workbenchSource") },
                { value: "cli", label: t("page.cliSource") },
              ]}
              onChange={(value) => {
                setCreating(false);
                void navigate({ to: "/code", search: { source: value } });
              }}
            />
          )}
          {source !== "cli" && (
            <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {t("page.newTask")}
            </Button>
          )}
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        {source === "cli" ? (
          <Suspense
            fallback={<p className="p-6 text-sm text-muted">{t("page.loadingTerminal")}</p>}
          >
            <CliTerminal />
          </Suspense>
        ) : (
          <>
            {!railCollapsed ? (
              <CodeTaskRail
                tasks={sorted}
                selectedTaskId={selected?.id}
                creating={creating}
                width={railWidth}
                dragging={railDragging}
                loading={tasks.isLoading}
                fetching={tasks.isFetching}
                hasError={Boolean(tasks.error)}
                clearing={clearTasks.isPending}
                onClear={requestClearTasks}
                onRefresh={() => void tasks.refetch()}
                onSelect={choose}
              />
            ) : null}
            <ElasticPanelHandle
              width={railWidth}
              collapsed={railCollapsed}
              onDraggingChange={setRailDragging}
              onWidthChange={(next) => {
                preferredRailWidth.current = next;
                setRailWidth(next);
              }}
              onCollapsedChange={(collapsed) => {
                setRailDragging(false);
                if (collapsed) preferredRailWidth.current = railWidthRef.current;
                setRailCollapsed(collapsed);
                if (!collapsed) setRailWidth(preferredRailWidth.current || 220);
              }}
            />
            {creating ? (
              <div className="min-w-0 flex-1 overflow-y-auto p-8">
                <CodeTaskComposer
                  key={source}
                  source={source}
                  onClose={() => setCreating(false)}
                  onCreated={(task) => {
                    void client.invalidateQueries({ queryKey: ["code", source] });
                    choose(task.id);
                  }}
                />
              </div>
            ) : selected ? (
              <CodeTaskDetail
                key={`${source}:${selected.id}`}
                task={selected}
                source={source}
                onWorkspaceViewChange={onWorkspaceViewChange}
              />
            ) : (
              <div className="flex min-w-0 flex-1 flex-col items-center justify-center p-8">
                <AppMark alt="AgentDesk" className="mb-7 h-20 w-20" />
                <p className="mb-3 font-mono text-[10px] tracking-[0.24em] text-emerald-500">
                  AGENTDESK / CODE
                </p>
                <h2 className="text-2xl font-semibold tracking-tight">{t("empty.title")}</h2>
                <p className="mt-3 max-w-md text-center text-sm leading-7 text-muted">
                  {tasks.error
                    ? tasks.error.message
                    : search.task || search.c
                      ? t("empty.taskNotFound")
                      : t("empty.description")}
                </p>
                <div className="my-8 flex items-center gap-5 text-xs text-muted">
                  <span className="flex items-center gap-2">
                    <FileCode2 className="h-4 w-4" />
                    {t("empty.readProject")}
                  </span>
                  <ArrowRight className="h-3 w-3 text-subtle" />
                  <span className="flex items-center gap-2">
                    <GitCompareArrows className="h-4 w-4" />
                    {t("empty.reviewChanges")}
                  </span>
                  <ArrowRight className="h-3 w-3 text-subtle" />
                  <span className="flex items-center gap-2">
                    <Terminal className="h-4 w-4" />
                    {t("empty.runVerification")}
                  </span>
                </div>
                <Button
                  variant="primary"
                  onClick={() => (tasks.error ? void tasks.refetch() : setCreating(true))}
                >
                  {tasks.error ? t("empty.reconnect") : t("empty.startTask")}
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
                <Link to="/" className="mt-5 text-xs text-subtle hover:text-fg">
                  {t("empty.startFromBotChat")} <ArrowDown className="ml-1 inline h-3 w-3" />
                </Link>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
