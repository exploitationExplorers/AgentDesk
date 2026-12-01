import { useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { BootScreen } from "./BootScreen";
import { MobileLogin } from "./MobileLogin";
import { ProviderView } from "./ProviderView";
import type { AgentModelBinding, RunEventRecord, Task } from "@agentdesk/shared";
import {
  CloudApi,
  CloudApiError,
  cloudPath,
  errorMessage,
  requestId,
  type CloudApproval,
  type CloudHost,
  type CloudProject,
  type CloudProvider,
  type CloudSession,
  type CloudTaskSnapshot,
  type CloudExecutor,
} from "../../lib/cloud-api";
import { Button, Notice, Refresh } from "./components";
import { TransfersView } from "./TransfersView";
import { ConnectorsView } from "./ConnectorsView";
import { ExecutorsView } from "./ExecutorsView";
import { StorageView } from "./StorageView";
import { RepositorySetupView } from "./RepositorySetupView";
import { GlassNavigation } from "./GlassNavigation";
import { useCloudQuery, useOnline } from "./hooks";
import { WorkspaceView } from "./WorkspaceView";
import { ProjectView } from "./ProjectView";
import { TasksView } from "./TasksView";
import { TaskView } from "./TaskView";
import { NewTaskView } from "./NewTaskView";
import { ApprovalsView } from "./ApprovalsView";
import { GitView } from "./GitView";
import { SettingsView } from "./SettingsView";
import { record, str } from "./mobile-json";

type Page =
  | "workspace"
  | "tasks"
  | "approvals"
  | "settings"
  | "project"
  | "task"
  | "new-task"
  | "git"
  | "providers"
  | "connectors"
  | "executors"
  | "storage"
  | "repository-setup"
  | "transfers";
type Collection<T> = { [key: string]: unknown } & {
  items?: T[];
  hosts?: T[];
  projects?: T[];
  tasks?: T[];
  approvals?: T[];
  providers?: T[];
  executors?: T[];
};
const arr = <T,>(value: Collection<T> | undefined, key: keyof Collection<T>): T[] =>
  Array.isArray(value?.[key]) ? (value[key] as T[]) : [];
const api = new CloudApi();

export function MobileApp() {
  const online = useOnline();
  const [session, setSession] = useState<CloudSession | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  const [hostId, setHostId] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [page, setPage] = useState<Page>("workspace");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [updated, setUpdated] = useState(false);
  const eventAbort = useRef<AbortController | null>(null);
  const dataGeneration = useRef(0);
  const [taskEvents, setTaskEvents] = useState<RunEventRecord[]>([]);
  const [streamState, setStreamState] = useState<"connected" | "reconnecting" | null>(null);

  const clearIdentity = () => {
    dataGeneration.current++;
    api.clear();
    setSession(null);
    setHostId(null);
    setProjectId(null);
    setTaskId(null);
    setTaskEvents([]);
    setStreamState(null);
    eventAbort.current?.abort();
    setNotice("");
    setBusy(false);
    setPage("workspace");
  };
  api.onUnauthorized = clearIdentity;

  useEffect(() => {
    const abort = new AbortController();
    void api
      .session(abort.signal)
      .then((current) => {
        if (abort.signal.aborted) return;
        setSession(current);
        setSessionReady(true);
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return;
        if (!(error instanceof CloudApiError && error.status === 401))
          setNotice(errorMessage(error));
        setSessionReady(true);
      });
    return () => abort.abort();
  }, []);

  useEffect(() => {
    const showUpdate = () => setUpdated(true);
    const showError = (event: Event) => setNotice(str((event as CustomEvent<unknown>).detail));
    window.addEventListener("cloud-update", showUpdate);
    window.addEventListener("cloud-error", showError);
    return () => {
      window.removeEventListener("cloud-update", showUpdate);
      window.removeEventListener("cloud-error", showError);
    };
  }, []);

  const hostsQuery = useCloudQuery<Collection<CloudHost>>(api, session ? cloudPath("hosts") : null);
  const hosts = arr(hostsQuery.data, "hosts");
  const selectedHost =
    hosts.find((host) => host.id === hostId) ??
    hosts.find((host) => host.kind === "cloud") ??
    hosts[0] ??
    null;
  const actualHostId = selectedHost?.id ?? null;
  const projectsQuery = useCloudQuery<Collection<CloudProject>>(
    api,
    session && actualHostId ? cloudPath("hosts", actualHostId, "projects") : null,
  );
  const projects = arr(projectsQuery.data, "projects");
  const selectedProject =
    projects.find((project) => project.id === projectId) ?? projects[0] ?? null;
  const actualProjectId = selectedProject?.id ?? null;
  const tasksPath =
    session && actualHostId
      ? `${cloudPath("hosts", actualHostId, "tasks")}${actualProjectId ? `?projectId=${encodeURIComponent(actualProjectId)}` : ""}`
      : null;
  const tasksQuery = useCloudQuery<Collection<Task>>(api, tasksPath);
  const tasks = arr(tasksQuery.data, "tasks");
  const approvalsQuery = useCloudQuery<Collection<CloudApproval>>(
    api,
    session ? cloudPath("approvals") : null,
  );
  const approvals = arr(approvalsQuery.data, "approvals").filter(
    (item) => item.context.hostId === actualHostId,
  );
  const providersQuery = useCloudQuery<Collection<CloudProvider>>(
    api,
    session && actualHostId ? cloudPath("hosts", actualHostId, "providers") : null,
  );
  const providers = arr(providersQuery.data, "providers");
  const bindings = Array.isArray(providersQuery.data?.bindings)
    ? (providersQuery.data.bindings as AgentModelBinding[])
    : [];
  const executorsQuery = useCloudQuery<Collection<CloudExecutor>>(
    api,
    session && actualHostId ? cloudPath("hosts", actualHostId, "executors") : null,
  );
  const executors = arr(executorsQuery.data, "executors");
  const projectTasks = useCloudQuery<Collection<Task>>(
    api,
    session && actualHostId && actualProjectId
      ? `${cloudPath("hosts", actualHostId, "tasks")}?projectId=${encodeURIComponent(actualProjectId)}`
      : null,
  );
  const detailQuery = useCloudQuery<CloudTaskSnapshot>(
    api,
    session && actualHostId && taskId ? cloudPath("hosts", actualHostId, "tasks", taskId) : null,
  );
  const taskSnapshot = detailQuery.data;
  const observedTaskId = taskSnapshot?.task?.id;
  const refreshTaskDetail = detailQuery.refresh;
  const refreshApprovals = approvalsQuery.refresh;
  const refreshTasks = tasksQuery.refresh;

  useEffect(() => {
    if (actualHostId && actualHostId !== hostId) setHostId(actualHostId);
    if (actualProjectId && actualProjectId !== projectId) setProjectId(actualProjectId);
  }, [actualHostId, actualProjectId, hostId, projectId]);

  useEffect(() => {
    if (!session || !actualHostId || !taskId || !observedTaskId) return;
    const controller = new AbortController();
    eventAbort.current = controller;
    const stop = api.watchTask(
      actualHostId,
      taskId,
      (event) => {
        if (!controller.signal.aborted) {
          setTaskEvents((events) =>
            events.some((item) => item.seq === event.seq) ? events : [...events, event].slice(-120),
          );
          if (
            [
              "task_status",
              "run_status",
              "run_started",
              "run_ended",
              "approval_required",
              "approval_resolved",
              "done",
              "error",
            ].includes(event.event.type)
          ) {
            refreshTaskDetail();
            refreshApprovals();
            refreshTasks();
          }
        }
      },
      (state) => {
        if (!controller.signal.aborted) {
          if (state === "history_expired") {
            setTaskEvents([]);
            setNotice("部分运行记录已按留存策略回收，请查看任务结果与产物。");
            refreshTaskDetail();
            setStreamState("connected");
          } else setStreamState(state);
        }
      },
      (error) => {
        if (controller.signal.aborted) return;
        setNotice(error.message);
        setStreamState(null);
      },
    );
    return () => {
      stop();
      controller.abort();
      if (eventAbort.current === controller) eventAbort.current = null;
    };
  }, [
    session,
    actualHostId,
    taskId,
    observedTaskId,
    refreshTaskDetail,
    refreshApprovals,
    refreshTasks,
  ]);

  const navigate = (next: Page) => {
    setNotice("");
    setPage(next);
  };
  const selectHost = (value: string) => {
    if (value === hostId) return;
    dataGeneration.current++;
    setBusy(false);
    api.cancelPending();
    eventAbort.current?.abort();
    setHostId(value);
    setProjectId(null);
    setTaskId(null);
    setTaskEvents([]);
    setStreamState(null);
    approvalsQuery.refresh();
    navigate("workspace");
  };
  const selectProject = (project: CloudProject) => {
    setProjectId(project.id);
    setTaskId(null);
    setTaskEvents([]);
    navigate("project");
  };
  const selectTask = (id: string) => {
    setTaskId(id);
    setTaskEvents([]);
    navigate("task");
  };
  const refresh = () => {
    hostsQuery.refresh();
    projectsQuery.refresh();
    tasksQuery.refresh();
    approvalsQuery.refresh();
    providersQuery.refresh();
    executorsQuery.refresh();
    projectTasks.refresh();
    detailQuery.refresh();
  };
  const perform = async (
    action: () => Promise<unknown>,
    success: string,
    refreshAfter = true,
  ): Promise<boolean> => {
    if (!online) {
      setNotice("当前离线，已禁用写操作。网络恢复后请刷新状态。");
      return false;
    }
    const generation = dataGeneration.current;
    setBusy(true);
    setNotice("");
    try {
      await action();
      if (generation !== dataGeneration.current) return false;
      setNotice(success);
      if (refreshAfter) refresh();
      return true;
    } catch (error) {
      if (generation === dataGeneration.current) setNotice(errorMessage(error));
      return false;
    } finally {
      if (generation === dataGeneration.current) setBusy(false);
    }
  };
  const logout = () =>
    void perform(
      async () => {
        await api.request("/api/v1/logout", {}, "POST");
        clearIdentity();
        setSessionReady(true);
      },
      "已退出登录",
      false,
    );
  const activeTab =
    page === "tasks" || page === "task"
      ? 1
      : page === "approvals"
        ? 2
        : page === "settings" ||
            page === "storage" ||
            page === "providers" ||
            page === "connectors" ||
            page === "transfers"
          ? 3
          : 0;
  const title = (
    {
      workspace: "工作区",
      tasks: "任务",
      approvals: "审批",
      settings: "设置",
      project: "项目",
      task: "任务详情",
      "new-task": "新建任务",
      git: "Git 操作",
      providers: "模型配置",
      connectors: "电脑连接",
      executors: "Codex 授权",
      storage: "云宿主存储",
      "repository-setup": "添加仓库",
      transfers: "取回改动",
    } satisfies Record<Page, string>
  )[page];

  if (!sessionReady) return <BootScreen />;
  if (!session)
    return (
      <MobileLogin
        api={api}
        notice={notice}
        clearNotice={() => setNotice("")}
        onSession={(value) => {
          setSession(value);
          setNotice("");
        }}
      />
    );

  const body = (() => {
    if (page === "workspace")
      return (
        <WorkspaceView
          selectedHost={selectedHost}
          hosts={hosts}
          hostId={actualHostId}
          hostLoading={hostsQuery.loading}
          projects={projects}
          projectsLoading={projectsQuery.loading}
          tasks={tasks}
          onSelectHost={selectHost}
          onProject={selectProject}
          onTask={selectTask}
          onApprovals={() => navigate("approvals")}
          onCreate={() => navigate("new-task")}
          onAddRepo={() =>
            navigate(selectedHost?.kind === "cloud" ? "repository-setup" : "connectors")
          }
        />
      );
    if (page === "project" && selectedProject)
      return (
        <ProjectView
          project={selectedProject}
          host={selectedHost}
          tasks={arr(projectTasks.data, "tasks")}
          loading={projectTasks.loading}
          onBack={() => navigate("workspace")}
          onTask={selectTask}
          onCreate={() => navigate("new-task")}
          onGit={() => navigate("git")}
        />
      );
    if (page === "tasks")
      return <TasksView tasks={tasks} loading={tasksQuery.loading} onTask={selectTask} />;
    if (page === "task" && taskId)
      return (
        <TaskView
          key={`${actualHostId}:${taskId}`}
          snapshot={taskSnapshot}
          events={taskEvents}
          streamState={streamState}
          loading={detailQuery.loading}
          onBack={() => navigate("tasks")}
          onRefresh={detailQuery.refresh}
          onFollowup={(message, clientRequestId) =>
            perform(
              () =>
                api.request(cloudPath("hosts", actualHostId ?? "", "tasks", taskId, "followup"), {
                  message,
                  clientRequestId,
                }),
              "已提交后续任务",
            )
          }
          onCancel={() =>
            perform(
              () =>
                api.request(cloudPath("hosts", actualHostId ?? "", "tasks", taskId, "cancel"), {
                  clientRequestId: requestId(),
                }),
              "已发送停止请求",
            )
          }
        />
      );
    if (page === "new-task")
      return (
        <NewTaskView
          key={`${actualHostId}:${actualProjectId}`}
          host={selectedHost}
          project={selectedProject}
          executors={executors}
          onBack={() => navigate(selectedProject ? "project" : "workspace")}
          onSubmit={(payload) =>
            perform(
              async () => {
                const response = await api.request<unknown>(
                  cloudPath(
                    "hosts",
                    actualHostId ?? "",
                    "projects",
                    actualProjectId ?? "",
                    "tasks",
                  ),
                  payload,
                );
                const task = record(response).task;
                const id = str(record(task).id, str(record(response).taskId));
                if (!id)
                  throw new Error(
                    "服务没有返回任务 ID。请先刷新任务列表确认是否已受理，再决定是否重试。",
                  );
                setTaskId(id);
                setTaskEvents([]);
                navigate("task");
              },
              "任务已受理",
              false,
            )
          }
        />
      );
    if (page === "approvals")
      return (
        <ApprovalsView
          api={api}
          host={selectedHost}
          approvals={approvals}
          loading={approvalsQuery.loading}
          busy={busy}
          onResolved={() => {
            setNotice("审批决定已提交");
            approvalsQuery.refresh();
            detailQuery.refresh();
          }}
        />
      );
    if (page === "git" && selectedProject)
      return (
        <GitView
          key={`${actualHostId}:${actualProjectId}`}
          api={api}
          hostId={actualHostId ?? ""}
          project={selectedProject}
          busy={busy}
          onAction={perform}
          onBack={() => navigate("project")}
        />
      );
    if (page === "providers")
      return (
        <ProviderView
          key={actualHostId}
          host={selectedHost}
          providers={providers}
          bindings={bindings}
          allowServerCredentials={
            providersQuery.data?.credentialPolicy != null &&
            typeof providersQuery.data.credentialPolicy === "object" &&
            "allowServerCredentials" in providersQuery.data.credentialPolicy &&
            providersQuery.data.credentialPolicy.allowServerCredentials === true
          }
          loading={providersQuery.loading}
          busy={busy}
          onSave={(id, body) =>
            perform(
              () =>
                api.request(cloudPath("hosts", actualHostId ?? "", "providers", id), body, "PUT"),
              "模型配置已保存",
            )
          }
          onTest={(id) =>
            perform(
              () =>
                api.request(cloudPath("hosts", actualHostId ?? "", "providers", id, "test"), {}),
              "模型连通性检查完成",
            )
          }
          onUseForBot={(provider) =>
            perform(
              () =>
                api.request(
                  cloudPath("hosts", actualHostId ?? "", "provider-bindings"),
                  {
                    bindings: ["orchestrator", "code", "reviewer"].map((agent) => ({
                      agent,
                      providerId: provider.id,
                      model: provider.defaultModel,
                      fallbackProviderIds: [],
                    })),
                  },
                  "PUT",
                ),
              "Bot 任务的规划、编码和审阅模型已更新",
            )
          }
          onBack={() => navigate("settings")}
        />
      );
    if (page === "storage")
      return (
        <StorageView
          key={actualHostId}
          api={api}
          host={selectedHost}
          isOwner={session.user.role === "owner"}
          onBack={() => navigate("settings")}
        />
      );
    if (page === "connectors")
      return (
        <ConnectorsView
          api={api}
          onBack={() => {
            hostsQuery.refresh();
            navigate("settings");
          }}
        />
      );
    if (page === "executors")
      return (
        <ExecutorsView
          key={actualHostId}
          api={api}
          host={selectedHost}
          onBack={() => {
            executorsQuery.refresh();
            navigate("settings");
          }}
        />
      );
    if (page === "repository-setup")
      return (
        <RepositorySetupView
          key={actualHostId}
          api={api}
          host={selectedHost}
          onBack={() => {
            projectsQuery.refresh();
            navigate("workspace");
          }}
        />
      );
    if (page === "transfers")
      return (
        <TransfersView
          api={api}
          hosts={hosts}
          onBack={() => {
            projectsQuery.refresh();
            navigate("settings");
          }}
        />
      );
    return (
      <SettingsView
        session={session}
        host={selectedHost}
        providers={providers}
        executors={executors}
        onProviders={() => navigate("providers")}
        onConnectors={() => navigate("connectors")}
        onExecutors={() => navigate("executors")}
        onStorage={() => navigate("storage")}
        onTransfers={() => navigate("transfers")}
        onLogout={logout}
      />
    );
  })();

  return (
    <div className="m-app">
      <header className="m-app-header">
        <div>
          <p className="m-app-eyebrow">AGENTDESK / CONTROL ROOM</p>
          <h1>{title}</h1>
        </div>
        <div className="m-header-actions">
          <span
            className={`m-net${online ? " is-online" : " is-offline"}`}
            aria-label={online ? "在线" : "离线"}
          >
            <span />
          </span>
          <Refresh onClick={refresh} busy={hostsQuery.loading || tasksQuery.loading} />
          <button
            type="button"
            className="m-create-avatar"
            aria-label="新建任务"
            onClick={() => navigate("new-task")}
          >
            <Plus size={18} aria-hidden="true" />
          </button>
        </div>
      </header>
      <main className="m-main">
        {!online && <Notice error>离线模式：显示的数据可能已过期，所有写操作已暂停。</Notice>}
        {(hostsQuery.error ||
          projectsQuery.error ||
          tasksQuery.error ||
          detailQuery.error ||
          providersQuery.error ||
          executorsQuery.error ||
          approvalsQuery.error) && (
          <Notice error>
            {hostsQuery.error ||
              projectsQuery.error ||
              tasksQuery.error ||
              detailQuery.error ||
              providersQuery.error ||
              executorsQuery.error ||
              approvalsQuery.error}
          </Notice>
        )}
        {notice && (
          <Notice
            error={notice.includes("失败") || notice.includes("无法") || notice.includes("过期")}
          >
            {notice}
          </Notice>
        )}
        {body}
      </main>
      <GlassNavigation
        active={activeTab}
        onChange={(index) =>
          navigate(
            (["workspace", "tasks", "approvals", "settings"] as Page[])[index] ?? "workspace",
          )
        }
        onCreate={() => navigate("new-task")}
      />
      {updated && (
        <div className="m-update">
          <span>有新版界面可用。</span>
          <Button
            variant="secondary"
            onClick={() => {
              navigator.serviceWorker?.addEventListener(
                "controllerchange",
                () => window.location.reload(),
                { once: true },
              );
              void navigator.serviceWorker
                ?.getRegistration()
                .then((registration) => registration?.waiting?.postMessage("activate-update"));
            }}
          >
            更新
          </Button>
          <button aria-label="关闭" onClick={() => setUpdated(false)}>
            <X size={18} />
          </button>
        </div>
      )}
    </div>
  );
}
