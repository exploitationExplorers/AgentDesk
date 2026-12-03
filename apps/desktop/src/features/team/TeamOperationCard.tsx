import type { TeamDetail, TeamOperation, TeamOperationAction } from "@agentdesk/shared";
import { TeamOperationsHandoffSummary } from "./TeamOperationsHandoffSummary";

const statusText: Record<TeamOperation["status"], string> = {
  pending: "待审批",
  approved: "已批准 · 待执行",
  rejected: "已拒绝",
  revoked: "已撤回批准",
  executing: "执行中 · 等待回执",
  needs_review: "结果待核对",
  completed: "已完成 · 读回一致",
  conflicted: "目标已变化 · 未写入",
};

export function TeamOperationCard({
  operation,
  detail,
  busy,
  act,
  restore,
  onLocateSource,
}: {
  operation: TeamOperation;
  detail: TeamDetail;
  busy: boolean;
  act: (action: TeamOperationAction["action"]) => void;
  restore?: () => void;
  onLocateSource: (messageId: string) => void;
}) {
  const name = (memberId: string) =>
    detail.members.find((member) => member.id === memberId)?.name ?? "项目成员";
  const time = (at: string) => new Date(at).toLocaleString("zh-CN");
  const source = detail.messages.find((message) => message.id === operation.sourceMessageId);
  const owner = detail.me.role === "owner";
  const { connector, handoff, restoresOperationId } = operation.preview;
  const canVerify = operation.status === "executing" || operation.status === "needs_review";
  return (
    <article className="team-task team-operation">
      <div className="team-task-heading">
        <h3>
          {restoresOperationId ? "恢复记录图片" : connector ? "更新记录图片" : "修改项目目标"}
        </h3>
        <span role="status">{statusText[operation.status]}</span>
      </div>
      <p className="team-muted">
        {detail.room.name} · {name(operation.requester.memberId)}
        {operation.requester.kind === "agent" ? "的 Agent" : ""} · {time(operation.requester.at)}
      </p>
      {source ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="team-muted [overflow-wrap:anywhere]">
            来源消息 · {source.content.slice(0, 120)}
          </p>
          <button
            className="cc-text-button"
            type="button"
            onClick={() => onLocateSource(source.id)}
          >
            查看群聊原消息
          </button>
        </div>
      ) : null}
      {connector ? (
        <p className="team-muted">
          {connector.name} · 测试环境 · {connector.targetName}（{operation.preview.targetId}）
        </p>
      ) : null}
      {restoresOperationId ? (
        <p className="team-muted [overflow-wrap:anywhere]">
          原操作编号 · <code>{restoresOperationId}</code>
        </p>
      ) : null}
      {handoff ? (
        <details className="space-y-2 rounded-lg border border-border p-3 text-sm" open>
          <summary className="cursor-pointer font-medium">联调交接 · {handoff.taskTitle}</summary>
          <TeamOperationsHandoffSummary handoff={handoff} />
          <p className="[overflow-wrap:anywhere]">
            交付提交 · <code>{handoff.delivery.revision}</code>
          </p>
          <ul className="space-y-1 [overflow-wrap:anywhere]" aria-label="联调检查结果">
            {handoff.delivery.checks.map((check, index) => (
              <li key={index}>
                {check.name} · exit {check.exitCode}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <dl className="team-operation-preview">
        <div>
          <dt>修改前</dt>
          <dd>{operation.preview.before.value || "未设置"}</dd>
        </div>
        <div>
          <dt>拟修改为</dt>
          <dd>{operation.preview.after || "未设置"}</dd>
        </div>
      </dl>
      {"approval" in operation ? (
        <p className="team-muted">
          {name(operation.approval.memberId)}批准于 {time(operation.approval.at)}
        </p>
      ) : null}
      {"decision" in operation ? (
        <p className="team-muted">
          {name(operation.decision.memberId)}处理于 {time(operation.decision.at)}
        </p>
      ) : null}
      {"execution" in operation ? (
        <div className="team-operation-readback">
          <p className="team-muted">
            {name(operation.execution.memberId)}执行于 {time(operation.execution.at)}
          </p>
          {"verified" in operation.execution && operation.execution.verified ? (
            <p className="team-muted">
              {name(operation.execution.verified.memberId)}核对于{" "}
              {time(operation.execution.verified.at)}
            </p>
          ) : null}
          {"observed" in operation.execution ? (
            <dl className="team-operation-preview">
              <div>
                <dt>读回结果</dt>
                <dd>{operation.execution.observed.value || "未设置"}</dd>
              </div>
            </dl>
          ) : null}
        </div>
      ) : null}
      {owner && operation.status === "pending" ? (
        <div className="team-task-controls">
          <button className="cc-primary" disabled={busy} onClick={() => act("approve")}>
            批准预览
          </button>
          <button disabled={busy} onClick={() => act("reject")}>
            拒绝
          </button>
        </div>
      ) : null}
      {owner && operation.status === "approved" ? (
        <div className="team-task-controls">
          <button className="cc-primary" disabled={busy} onClick={() => act("execute")}>
            执行修改
          </button>
          <button disabled={busy} onClick={() => act("revoke")}>
            撤回批准
          </button>
        </div>
      ) : null}
      {owner && canVerify ? (
        <div className="team-task-controls">
          <button disabled={busy} onClick={() => act("verify")}>
            重新查询回执
          </button>
        </div>
      ) : null}
      {restore ? (
        <div className="team-task-controls">
          <button disabled={busy} onClick={restore}>
            发起恢复预览
          </button>
        </div>
      ) : null}
    </article>
  );
}
