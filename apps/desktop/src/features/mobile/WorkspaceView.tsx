import { ChevronDown, Cloud, Laptop, Plus, ShieldCheck } from "lucide-react";
import { CollabScene } from "./CollabScene";
import { LoadingRows } from "./LoadingRows";
import { ProjectCards } from "./ProjectCards";
import { TaskRows } from "./TaskRows";
import type { Task } from "@agentdesk/shared";
import { type CloudHost, type CloudProject } from "../../lib/cloud-api";
import { Button, Empty } from "./components";
import { displayTime } from "./hooks";

export function WorkspaceView({
  selectedHost,
  hosts,
  hostId,
  hostLoading,
  projects,
  projectsLoading,
  tasks,
  onSelectHost,
  onProject,
  onTask,
  onApprovals,
  onCreate,
  onAddRepo,
}: {
  selectedHost: CloudHost | null;
  hosts: CloudHost[];
  hostId: string | null;
  hostLoading: boolean;
  projects: CloudProject[];
  projectsLoading: boolean;
  tasks: Task[];
  onSelectHost: (id: string) => void;
  onProject: (project: CloudProject) => void;
  onTask: (id: string) => void;
  onApprovals: () => void;
  onCreate: () => void;
  onAddRepo: () => void;
}) {
  const pending = tasks.filter((task) => task.status.startsWith("awaiting_")).length;
  const active = tasks.filter((task) =>
    ["queued", "planning", "running"].includes(task.status),
  ).length;
  const completed = tasks.filter((task) =>
    ["completed", "succeeded", "closed"].includes(task.status),
  ).length;
  const fallbackBranch = selectedHost?.kind === "cloud" ? "云端工作区" : "已授权目录";
  const online = selectedHost?.status === "online";
  return (
    <>
      <section className="m-runner" aria-label="执行端与任务概览">
        <div className="m-runner-line">
          <span className="m-runner-icon">
            {selectedHost?.kind === "cloud" ? (
              <Cloud size={18} aria-hidden="true" />
            ) : (
              <Laptop size={18} aria-hidden="true" />
            )}
          </span>
          <div className="m-runner-info">
            <strong>{selectedHost?.name ?? "尚未连接执行宿主"}</strong>
            <p>
              <span className={`m-online${online ? "" : " is-offline"}`}>
                <i className="m-dot" />
                {online ? "在线" : "离线"}
              </span>
              <span> · 最近活动 {displayTime(selectedHost?.lastSeen)}</span>
            </p>
          </div>
          <label className="m-runner-switch" aria-label="切换执行端">
            <select
              aria-label="当前执行宿主"
              value={hostId ?? ""}
              onChange={(event) => onSelectHost(event.target.value)}
              disabled={!hosts.length}
            >
              {hosts.map((host) => (
                <option key={host.id} value={host.id}>
                  {host.name}
                </option>
              ))}
            </select>
            <ChevronDown size={17} aria-hidden="true" />
          </label>
        </div>
        <div className="m-metrics">
          <div className="m-metric">
            <strong>{active}</strong>
            <span>执行中</span>
          </div>
          <div className={`m-metric${pending ? " is-attention" : ""}`}>
            <button
              type="button"
              className="m-metric-btn"
              onClick={onApprovals}
              aria-label="查看待审批"
            >
              <strong>{pending}</strong>
              <span>待审批</span>
            </button>
          </div>
          <div className="m-metric">
            <strong>{completed}</strong>
            <span>已完成</span>
          </div>
        </div>
      </section>

      <section className="m-section">
        <div className="m-section-head">
          <h2>
            你的项目
            <small>{projects.length || 0}</small>
          </h2>
          <button type="button" className="m-text-button" onClick={onAddRepo}>
            <Plus size={14} aria-hidden="true" />
            添加项目
          </button>
        </div>
        {projectsLoading || hostLoading ? (
          <LoadingRows count={2} />
        ) : projects.length ? (
          <ProjectCards
            projects={projects}
            host={selectedHost}
            fallbackBranch={fallbackBranch}
            onSelect={onProject}
          />
        ) : (
          <Empty title={selectedHost ? "这个宿主还没有可用项目" : "添加执行宿主以开始"}>
            已连接的仓库和办公室项目会显示在这里。
          </Empty>
        )}
      </section>

      <CollabScene tasks={tasks} onOpenTask={onTask} />

      <section className="m-section m-recent">
        <div className="m-section-head">
          <h2>最近任务</h2>
          <Button className="m-small-primary" onClick={onCreate}>
            <Plus size={15} aria-hidden="true" />
            新建任务
          </Button>
        </div>
        {tasks.length ? (
          <TaskRows tasks={tasks.slice(0, 3)} onSelect={onTask} />
        ) : (
          <Empty title="从一个小目标开始">
            检查代码、整理方案，或完成一次部署。
            <br />
            点击「新建任务」，让 Agent 帮你推进。
          </Empty>
        )}
      </section>

      <div className="m-helper">
        <ShieldCheck size={16} aria-hidden="true" />
        <p>
          <strong>放心交给 Agent，关键操作由你决定。</strong>
          <br />
          需要确认的操作会出现在「审批」中。
        </p>
      </div>
    </>
  );
}
