import { useState } from "react";
import { LoadingRows } from "./LoadingRows";
import { TaskRows } from "./TaskRows";
import type { Task } from "@agentdesk/shared";
import { Empty } from "./components";

export function TasksView({
  tasks,
  loading,
  onTask,
}: {
  tasks: Task[];
  loading: boolean;
  onTask: (id: string) => void;
}) {
  const [filter, setFilter] = useState("all");
  const filtered =
    filter === "running"
      ? tasks.filter(
          (task) =>
            ["queued", "planning", "running"].includes(task.status) ||
            task.status.startsWith("awaiting_"),
        )
      : filter === "completed"
        ? tasks.filter((task) =>
            ["completed", "succeeded", "failed", "cancelled", "closed"].includes(task.status),
          )
        : tasks;
  const filters: [string, string][] = [
    ["all", "全部"],
    ["running", "执行中"],
    ["completed", "已完成"],
  ];
  return (
    <>
      <p className="m-view-desc">跟踪 Agent 的执行过程与任务结果。</p>
      <div className="m-filters" role="tablist" aria-label="任务筛选">
        {filters.map(([value, label]) => (
          <button
            type="button"
            role="tab"
            className="m-filter"
            aria-selected={filter === value}
            aria-pressed={filter === value}
            key={value}
            onClick={() => setFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {loading ? (
        <LoadingRows count={4} />
      ) : filtered.length ? (
        <TaskRows tasks={filtered} onSelect={onTask} />
      ) : (
        <Empty title="这里还没有任务">
          {filter === "all" ? "创建任务后，进度与结果会显示在这里。" : "当前筛选下暂无任务。"}
        </Empty>
      )}
    </>
  );
}
