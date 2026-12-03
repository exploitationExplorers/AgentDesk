import { useState } from "react";
import {
  PrimaryTeamRepositoryId,
  teamRepositories,
  type TeamDetail,
  type TeamMessage,
  type TeamTaskInput,
} from "@agentdesk/shared";
import { errorText, teamTaskStatus } from "./team-task-display";

export function TeamTaskForm({
  detail,
  sourceMessage,
  save,
  busy,
  error,
  submitLabel = "分配任务",
}: {
  detail: TeamDetail;
  sourceMessage?: TeamMessage;
  save: (input: TeamTaskInput) => void;
  busy: boolean;
  error: unknown;
  submitLabel?: string;
}) {
  const repositories = teamRepositories(detail.room);
  const [repositoryId, setRepositoryId] = useState<string>(PrimaryTeamRepositoryId);
  const [kind, setKind] = useState<TeamTaskInput["kind"]>("develop");
  const dependencies = detail.tasks.filter(
    (task) =>
      task.status !== "cancelled" &&
      (kind === "develop" || (task.repositoryId ?? PrimaryTeamRepositoryId) === repositoryId),
  );
  return (
    <form
      className="cc-modal-form"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        save({
          ...(sourceMessage && { sourceMessageId: sourceMessage.id }),
          title: String(data.get("title")),
          instructions: String(data.get("instructions")),
          assigneeId: String(data.get("assignee")),
          kind,
          repositoryId: repositoryId === PrimaryTeamRepositoryId ? undefined : repositoryId,
          dependsOn: data.getAll("depends").map(String),
          acceptance: String(data.get("acceptance"))
            .split("\n")
            .map((value) => value.trim())
            .filter(Boolean),
        });
      }}
    >
      <label className="cc-field">
        任务名称
        <input name="title" required maxLength={200} />
      </label>
      <label className="cc-field">
        任务类型
        <select
          value={kind}
          onChange={(event) =>
            setKind(event.currentTarget.value === "integrate" ? "integrate" : "develop")
          }
        >
          <option value="develop">功能开发</option>
          <option value="integrate">汇总集成与回归</option>
        </select>
      </label>
      <label className="cc-field">
        任务仓库
        <select
          value={repositoryId}
          onChange={(event) => setRepositoryId(event.currentTarget.value)}
        >
          {repositories.map((binding) => (
            <option key={binding.id} value={binding.id}>
              {binding.name} · {binding.repository}
            </option>
          ))}
        </select>
      </label>
      <label className="cc-field">
        分配给
        <select name="assignee">
          {detail.members
            .filter((member) => !member.revoked)
            .map((member) => (
              <option value={member.id} key={member.id}>
                {member.name}
                {member.executor ? ` · ${member.executor}` : " · 尚未连接 Agent"}
              </option>
            ))}
        </select>
      </label>
      <label className="cc-field">
        开发要求与范围
        <textarea
          name="instructions"
          defaultValue={sourceMessage?.content}
          required
          maxLength={16000}
          rows={4}
        />
      </label>
      <label className="cc-field">
        验收标准（每行一项）
        <textarea name="acceptance" required rows={3} maxLength={12000} />
      </label>
      <fieldset className="team-dependencies">
        <legend>依赖任务（验收后才能领取）</legend>
        {dependencies.map((task) => (
          <label key={task.id}>
            <input type="checkbox" name="depends" value={task.id} />
            {task.title} · {teamTaskStatus[task.status]}
          </label>
        ))}
      </fieldset>
      <p className="cc-modal-note">
        集成任务只能选择同仓库的交付。开发任务可等待其他仓库的任务验收。测试命令由执行成员在本机配置。
      </p>
      {error ? <p role="alert">{errorText(error)}</p> : null}
      <button className="cc-primary" disabled={busy}>
        {submitLabel}
      </button>
    </form>
  );
}
