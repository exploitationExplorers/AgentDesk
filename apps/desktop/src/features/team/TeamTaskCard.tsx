import { CornerUpLeft } from "lucide-react";
import {
  PrimaryTeamRepositoryId,
  teamRepositories,
  type TeamDetail,
  type TeamReviewInput,
  type TeamTask,
} from "@agentdesk/shared";
import { TeamExecutionPanel } from "./TeamExecutionPanel";
import { TeamOperationsHandoffSummary } from "./TeamOperationsHandoffSummary";
import { TeamTaskDelivery } from "./TeamTaskDelivery";
import { TeamTaskReview } from "./TeamTaskReview";
import { isTeamHost } from "./team-api";
import { isTeamWorkerOnline, teamTaskStatus, teamTaskWorkerStatus } from "./team-task-display";

type TeamTaskCardProps = {
  task: TeamTask;
  onLocateSource: (messageId: string) => void;
  detail: TeamDetail;
  review: (input: TeamReviewInput) => void;
  control: (action: "accept" | "stop" | "retry") => void;
  busy: boolean;
  token: string;
};

export function TeamTaskCard({
  onLocateSource,
  task,
  detail,
  review,
  control,
  busy,
  token,
}: TeamTaskCardProps) {
  const owner = detail.me.role === "owner";
  const mine = task.assigneeId === detail.me.id;
  const assignee = detail.members.find((member) => member.id === task.assigneeId);
  const repositoryId = task.repositoryId ?? PrimaryTeamRepositoryId;
  const online = isTeamWorkerOnline(assignee, repositoryId);
  const waiting = task.status === "queued" && !!task.executionRequestedAt;
  const repository = teamRepositories(detail.room).find((binding) => binding.id === repositoryId);

  return (
    <article className={`team-task team-task-${task.status}`} data-testid="team-task">
      <div className="team-task-heading">
        <h3>{task.title}</h3>
        <span role="status">{waiting ? "已领取 · 等待本机" : teamTaskStatus[task.status]}</span>
      </div>
      <p className="team-muted">
        {task.kind === "integrate" ? "集成回归" : "功能开发"} · {repository?.name} ·{" "}
        {assignee?.name} · 第 {task.attempt} 次执行
      </p>
      <p>{task.progress}</p>
      {task.sourceMessageId ? (
        <SourceMessageLink messageId={task.sourceMessageId} onLocateSource={onLocateSource} />
      ) : null}
      <TeamExecutionPanel task={task} token={token} online={online} />
      {mine && !["approved", "cancelled", "submitted"].includes(task.status) ? (
        <div className="team-execution">
          <p className="team-muted">{teamTaskWorkerStatus(assignee, repository)}</p>
          {task.dependsOn.some(
            (id) => !detail.tasks.some((item) => item.id === id && item.status === "approved"),
          ) ? (
            <p className="team-muted">依赖任务尚未全部验收，接单后仍会等待依赖。</p>
          ) : null}
          <div className="team-task-controls">
            {task.status === "queued" && !waiting ? (
              <button
                className="cc-primary"
                disabled={busy || !assignee?.connectedAt}
                onClick={() => control("accept")}
              >
                领取任务
              </button>
            ) : null}
            {task.status === "blocked" ? (
              <button
                disabled={busy || !assignee?.connectedAt}
                onClick={() => {
                  if (
                    confirm(
                      "请确认旧终端任务已停止。重试将创建新分支，并在本机再次确认执行。继续？",
                    )
                  )
                    control("retry");
                }}
              >
                重试并领取
              </button>
            ) : null}
            {waiting || task.status === "running" ? (
              <button
                disabled={busy}
                onClick={() => {
                  if (confirm("停止本次任务？本机将在下次心跳停止，已产生的文件会保留。"))
                    control("stop");
                }}
              >
                {waiting ? "撤回领取" : "停止执行"}
              </button>
            ) : null}
          </div>
          <details>
            <summary>如何启动本机执行器</summary>
            <p>在自己的交互终端运行，替换成本机仓库与检查配置路径；保持终端打开并按提示确认。</p>
            <code className="team-command">
              {isTeamHost() ? "agentdesk-team work" : "agentdesk team work"} --repo "/本机/项目仓库"
              --runner-config "/本机/runner.json"
            </code>
            <p>
              Windows 可使用 agentdesk-team.cmd。runner.json 配置自己的 Agent 与项目实际检查命令。
            </p>
            {isTeamHost() ? (
              <a href="/downloads/TEAM-GUIDE.txt" target="_blank" rel="noreferrer">
                安装与配置说明
              </a>
            ) : null}
          </details>
        </div>
      ) : null}
      {!mine && owner && task.status === "running" ? (
        <button
          disabled={busy}
          onClick={() => {
            if (confirm("停止该成员正在执行的任务？")) control("stop");
          }}
        >
          停止执行
        </button>
      ) : null}
      <details>
        <summary>要求与验收标准</summary>
        <p className="team-pre">{task.instructions}</p>
        <ul>
          {task.acceptance.map((item, index) => (
            <li key={index}>{item}</li>
          ))}
        </ul>
        {task.dependsOn.length ? (
          <p>
            依赖：
            {task.dependsOn
              .map((id) => detail.tasks.find((item) => item.id === id)?.title ?? id)
              .join("、")}
          </p>
        ) : null}
      </details>
      <TeamTaskDelivery task={task} repository={repository} />
      {owner ? (
        <TeamTaskReview
          key={`${task.attempt}:${task.status}:${task.delivery?.revision ?? ""}`}
          task={task}
          busy={busy}
          onReview={review}
        />
      ) : null}
      {task.operationsHandoff ? (
        <TeamOperationsHandoffSummary handoff={task.operationsHandoff} />
      ) : null}
    </article>
  );
}

function SourceMessageLink({
  messageId,
  onLocateSource,
}: {
  messageId: string;
  onLocateSource: (messageId: string) => void;
}) {
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 text-sm text-brand"
      onClick={() => onLocateSource(messageId)}
    >
      <CornerUpLeft size={14} />
      查看需求原文
    </button>
  );
}
