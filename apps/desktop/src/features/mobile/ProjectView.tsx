import { Code2, GitBranch, GitCompareArrows, Sparkles } from "lucide-react";
import { LoadingRows } from "./LoadingRows";
import { TaskRows } from "./TaskRows";
import type { Task } from "@agentdesk/shared";
import { type CloudHost, type CloudProject } from "../../lib/cloud-api";
import { Back, Empty } from "./components";

export function ProjectView({
  project,
  host,
  tasks,
  loading,
  onBack,
  onTask,
  onCreate,
  onGit,
}: {
  project: CloudProject;
  host: CloudHost | null;
  tasks: Task[];
  loading: boolean;
  onBack: () => void;
  onTask: (id: string) => void;
  onCreate: () => void;
  onGit: () => void;
}) {
  return (
    <>
      <Back onClick={onBack} />
      <section className="m-project-hero">
        <span className="m-project-mark mark-1">
          <Code2 size={21} />
        </span>
        <div>
          <span className="m-overline">{host?.name ?? "HOST"}</span>
          <h2>{project.name}</h2>
          <span className="m-branch">
            <GitBranch size={14} />
            {project.branch || "当前工作区"}
          </span>
        </div>
      </section>
      <div className="m-action-grid">
        <button onClick={onCreate}>
          <span className="action-icon action-green">
            <Sparkles size={18} />
          </span>
          <strong>AI 任务</strong>
          <small>描述目标并开始</small>
        </button>
        <button onClick={onGit}>
          <span className="action-icon action-violet">
            <GitCompareArrows size={18} />
          </span>
          <strong>Git 操作</strong>
          <small>预览、提交与推送</small>
        </button>
      </div>
      <div className="m-section-head">
        <div>
          <span className="m-overline">ACTIVITY</span>
          <h2>项目任务</h2>
        </div>
        <span className="m-count">{tasks.length}</span>
      </div>
      {loading ? (
        <LoadingRows />
      ) : tasks.length ? (
        <TaskRows tasks={tasks} projectName={project.name} onSelect={onTask} />
      ) : (
        <Empty title="还没有任务" />
      )}
    </>
  );
}
