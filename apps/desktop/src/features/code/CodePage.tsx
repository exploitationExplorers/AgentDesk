import { lazy, Suspense, useCallback, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowRight,
  FileCode2,
  GitCompareArrows,
  Plus,
  Terminal,
  X,
} from "lucide-react";
import type { Task } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";
import { Button, Segmented } from "@agentdesk/ui";
import { AppMark } from "../../components/AppMark";
import { isCliWorkbench } from "../../lib/tauri";
import { toast } from "../../lib/toast";
import { codeRoute } from "../../router";
import { codeApi, type CodeSource } from "./api";
import { CodeTaskDetail } from "./CodeTaskDetail";
import { CodeTaskRail } from "./CodeTaskRail";
import { ElasticPanelHandle } from "./ElasticPanelHandle";
import "./elastic-panel.css";
import "./code-workspace.css";

const CliTerminal = lazy(() =>
  import("./CliTerminal").then((module) => ({ default: module.CliTerminal })),
);

/** 可归档：终态 + 待验收（清空侧栏历史）；进行中的执行不清理。 */
const CLEARABLE: ReadonlySet<Task["status"]> = new Set([
  "completed",
  "failed",
  "cancelled",
  "awaiting_review",
]);

function NewTask({
  source,
  onCreated,
  onClose,
}: {
  source: CodeSource;
  onCreated: (task: Task) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("code");
  const [goal, setGoal] = useState("");
  const [projectId, setProjectId] = useState("");
  const [projectPath, setProjectPath] = useState("");
  const projects = useQuery({
    queryKey: ["code-projects", source],
    queryFn: codeApi(source).projects,
  });
  const create = useMutation({
    mutationFn: () => {
      const project = projects.data?.find((p) => p.id === projectId);
      if (!project) throw new Error(t("newTask.projectRequired"));
      return codeApi(source).create(goal.trim(), goal.trim(), project.path);
    },
    onSuccess: onCreated,
  });
  const addProject = useMutation({
    mutationFn: () => codeApi(source).addProject(projectPath.trim()),
    onSuccess: async (project) => {
      await projects.refetch();
      setProjectId(project.id);
      setProjectPath("");
    },
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (projectId && goal.trim()) create.mutate();
      }}
      className="mx-auto w-full max-w-2xl rounded-2xl border bg-surface p-6 shadow-sm"
    >
      <div className="mb-5 flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold">{t("newTask.title")}</h2>
          <p className="mt-1 text-xs text-muted">{t("newTask.description")}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("newTask.close")}
          className="rounded-lg p-2 hover:bg-surface-2"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <label className="block text-xs font-medium">
        {t("newTask.project")}
        <select
          aria-label={t("newTask.projectLabel")}
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          className="mt-2 block w-full rounded-lg border bg-bg px-3 py-2 text-sm"
        >
          <option value="">{t("newTask.projectPlaceholder")}</option>
          {projects.data?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.path}
            </option>
          ))}
        </select>
      </label>
      {projects.error && (
        <p role="alert" className="mt-2 text-xs text-danger">
          {projects.error.message}
        </p>
      )}
      {projects.data?.length === 0 && (
        <p className="mt-2 text-xs text-muted">{t("newTask.emptyProjects")}</p>
      )}
      <details
        className="mt-3 text-xs text-muted"
        open={projects.data?.length === 0 ? true : undefined}
      >
        <summary className="cursor-pointer">{t("newTask.addProjectSummary")}</summary>
        <div className="mt-2 flex gap-2">
          <input
            aria-label={t("newTask.projectPath")}
            value={projectPath}
            onChange={(e) => setProjectPath(e.target.value)}
            placeholder={t("newTask.projectPathPlaceholder")}
            className="min-w-0 flex-1 rounded-lg border bg-bg px-3 py-2 font-mono"
          />
          <Button
            type="button"
            size="sm"
            disabled={!projectPath.trim()}
            loading={addProject.isPending}
            onClick={() => addProject.mutate()}
          >
            {t("newTask.addProject")}
          </Button>
        </div>
        {addProject.error && (
          <p role="alert" className="mt-2 text-danger">
            {addProject.error.message}
          </p>
        )}
      </details>
      <label className="mt-4 block text-xs font-medium">
        {t("newTask.goal")}
        <textarea
          aria-label={t("newTask.goal")}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          placeholder={t("newTask.goalPlaceholder")}
          rows={4}
          className="mt-2 w-full resize-y rounded-lg border bg-bg p-3 text-sm leading-relaxed"
        />
      </label>
      {create.error && (
        <p role="alert" className="mt-2 text-xs text-danger">
          {create.error.message}
        </p>
      )}
      <div className="mt-4 flex items-center justify-between gap-4">
        <span className="text-xs text-subtle">{t("newTask.approvalHint")}</span>
        <Button
          type="submit"
          variant="primary"
          loading={create.isPending}
          disabled={!projectId || !goal.trim()}
        >
          {t("newTask.submit")} <ArrowRight className="ml-1 h-4 w-4" />
        </Button>
      </div>
    </form>
  );
}

export function CodePage() {
  const { t } = useTranslation("code");
  const search = codeRoute.useSearch();
  // CLI 内置工作台已经连接当前实例，不能再发现另一个默认数据目录。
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
          <h1 className="text-lg font-semibold tracking-tight">编码</h1>
          <p className="mt-0.5 text-xs text-muted">从读文件到验证，每一步都在这里。</p>
        </div>
        <div className="ml-auto flex items-center gap-3">
          {cliWorkbench ? (
            <span className="flex items-center gap-1.5 text-xs text-muted">
              <Terminal className="h-3.5 w-3.5" /> 与 CLI 同步
            </span>
          ) : (
            <Segmented
              label="编码会话来源"
              value={source}
              options={[
                { value: "workbench", label: "工作台" },
                { value: "cli", label: "CLI 会话" },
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
              新任务
            </Button>
          )}
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        {source === "cli" ? (
          <Suspense fallback={<p className="p-6 text-sm text-muted">正在加载终端…</p>}>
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
                <NewTask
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
                <h2 className="text-2xl font-semibold tracking-tight">看见想法，变成代码。</h2>
                <p className="mt-3 max-w-md text-center text-sm leading-7 text-muted">
                  {tasks.error
                    ? tasks.error.message
                    : search.task || search.c
                      ? "暂未找到对应任务，等待会话产生执行记录。"
                      : "给 Agent 一个明确的目标。文件读取、代码差异与验证结果，会在同一个现场逐步呈现。"}
                </p>
                <div className="my-8 flex items-center gap-5 text-xs text-muted">
                  <span className="flex items-center gap-2">
                    <FileCode2 className="h-4 w-4" />
                    读取项目
                  </span>
                  <ArrowRight className="h-3 w-3 text-subtle" />
                  <span className="flex items-center gap-2">
                    <GitCompareArrows className="h-4 w-4" />
                    查看差异
                  </span>
                  <ArrowRight className="h-3 w-3 text-subtle" />
                  <span className="flex items-center gap-2">
                    <Terminal className="h-4 w-4" />
                    运行验证
                  </span>
                </div>
                <Button
                  variant="primary"
                  onClick={() => (tasks.error ? void tasks.refetch() : setCreating(true))}
                >
                  {tasks.error ? "重新连接" : "开始第一项任务"}
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
                <Link to="/" className="mt-5 text-xs text-subtle hover:text-fg">
                  也可以从 Bot 对话中发起 <ArrowDown className="ml-1 inline h-3 w-3" />
                </Link>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
