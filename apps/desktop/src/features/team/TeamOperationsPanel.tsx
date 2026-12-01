import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  TeamOperationPage,
  type TeamDetail,
  type TeamOperation,
  type TeamOperationAction,
  type TeamOperationInput,
} from "@agentdesk/shared";
import { useRef, useState } from "react";
import { TeamImageRecordField } from "./TeamImageRecordField";
import { teamRequest } from "./team-api";
import { errorText } from "./team-task-display";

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

function OperationCard({
  operation,
  detail,
  busy,
  act,
}: {
  operation: TeamOperation;
  detail: TeamDetail;
  busy: boolean;
  act: (action: TeamOperationAction["action"]) => void;
}) {
  const name = (memberId: string) =>
    detail.members.find((member) => member.id === memberId)?.name ?? "项目成员";
  const time = (at: string) => new Date(at).toLocaleString("zh-CN");
  const source = detail.messages.find((message) => message.id === operation.sourceMessageId);
  const owner = detail.me.role === "owner";
  const connector = operation.preview.connector;
  const canVerify = operation.status === "executing" || operation.status === "needs_review";
  return (
    <article className="team-task team-operation">
      <div className="team-task-heading">
        <h3>{connector ? "更新记录图片" : "修改项目目标"}</h3>
        <span role="status">{statusText[operation.status]}</span>
      </div>
      <p className="team-muted">
        {detail.room.name} · {name(operation.requester.memberId)}
        {operation.requester.kind === "agent" ? "的 Agent" : ""} · {time(operation.requester.at)}
      </p>
      {source ? <p className="team-muted">来源消息 · {source.content.slice(0, 120)}</p> : null}
      {connector ? (
        <p className="team-muted">
          {connector.name} · 测试环境 · {connector.targetName}（{operation.preview.targetId}）
        </p>
      ) : null}
      <dl className="team-operation-preview">
        <div>
          <dt>修改前</dt>
          <dd>{operation.preview.before.value || "未设置"}</dd>
        </div>
        <div>
          <dt>拟修改为</dt>
          <dd>{operation.preview.after}</dd>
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
    </article>
  );
}

export function TeamOperationsPanel({
  detail,
  token,
  source,
  clearSource,
  onChanged,
}: {
  detail: TeamDetail;
  token: string;
  source: TeamDetail["messages"][number] | undefined;
  clearSource: () => void;
  onChanged: () => void;
}) {
  const client = useQueryClient();
  const [before, setBefore] = useState<string>();
  const [value, setValue] = useState("");
  const [recordId, setRecordId] = useState("");
  const [tool, setTool] = useState<TeamOperationInput["tool"]>("project.goal.update");
  const pendingInput = useRef<TeamOperationInput | undefined>(undefined);
  const key = ["team", detail.room.id, detail.me.id, "operations"];
  const list = useQuery({
    queryKey: [...key, before ?? "latest"],
    queryFn: async () =>
      TeamOperationPage.parse(
        await teamRequest<unknown>(before ? `/operations?before=${before}` : "/operations", token),
      ),
    refetchInterval: 4000,
    retry: false,
  });
  const request = useMutation({
    mutationFn: (body: TeamOperationInput) => teamRequest("/operations", token, body),
    onSuccess: () => {
      pendingInput.current = undefined;
      setValue("");
      setRecordId("");
      setBefore(undefined);
      clearSource();
      void client.invalidateQueries({ queryKey: key });
    },
  });
  const action = useMutation({
    mutationFn: ({ id, action }: { id: string; action: TeamOperationAction["action"] }) =>
      teamRequest(`/operations/${id}/action`, token, { action }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: key });
      onChanged();
    },
  });
  const error = request.error ?? action.error ?? list.error;
  const imageConnector = list.data?.imageConnector;
  const isImage = tool === "record.image.update";
  return (
    <section className="team-operations team-tasks" aria-label="运营操作">
      <form
        className="cc-modal-form team-operation-form"
        onSubmit={(event) => {
          event.preventDefault();
          const next = value.trim();
          if (!next || request.isPending || (isImage && (!imageConnector || !recordId.trim())))
            return;
          const targetId = recordId.trim();
          const previous = pendingInput.current;
          const shared = {
            requestId: crypto.randomUUID(),
            value: next,
            sourceMessageId: source?.id,
          };
          const same =
            previous?.tool === tool &&
            previous.value === next &&
            previous.sourceMessageId === source?.id &&
            (previous.tool !== "record.image.update" || previous.targetId === targetId);
          const input: TeamOperationInput = same
            ? previous
            : isImage
              ? { ...shared, tool, targetId }
              : { ...shared, tool };
          pendingInput.current = input;
          request.mutate(input);
        }}
      >
        {imageConnector ? (
          <label className="cc-field">
            操作类型
            <select
              value={tool}
              disabled={request.isPending}
              onChange={(event) => {
                setTool(
                  event.currentTarget.value === "record.image.update"
                    ? "record.image.update"
                    : "project.goal.update",
                );
                setValue("");
                setRecordId("");
              }}
            >
              <option value="project.goal.update">修改项目目标</option>
              <option value="record.image.update">
                更新记录图片 · {imageConnector.name}（测试）
              </option>
            </select>
          </label>
        ) : null}
        {isImage ? (
          <>
            <TeamImageRecordField
              roomId={detail.room.id}
              memberId={detail.me.id}
              token={token}
              searchByName={imageConnector?.searchByName === true}
              value={recordId}
              disabled={request.isPending}
              onChange={setRecordId}
            />
            <label className="cc-field">
              新图片 HTTPS 地址
              <input
                type="url"
                required
                maxLength={2000}
                value={value}
                disabled={request.isPending}
                onChange={(event) => setValue(event.currentTarget.value)}
              />
            </label>
          </>
        ) : (
          <label className="cc-field">
            新的项目目标
            <textarea
              required
              rows={3}
              maxLength={12000}
              value={value}
              disabled={request.isPending}
              onChange={(event) => setValue(event.currentTarget.value)}
            />
          </label>
        )}
        {source ? (
          <div className="team-operation-source">
            <span>来源消息 · {source.content.slice(0, 120)}</span>
            <button className="cc-text-button" type="button" onClick={clearSource}>
              移除
            </button>
          </div>
        ) : null}
        <button
          className="cc-primary"
          disabled={
            request.isPending || !value.trim() || (isImage && (!recordId.trim() || !imageConnector))
          }
        >
          提交修改预览
        </button>
      </form>
      {error ? <p role="alert">{errorText(error)}</p> : null}
      {list.data?.items.length === 0 ? <p className="team-muted">暂无运营操作。</p> : null}
      {list.data?.items.map((operation) => (
        <OperationCard
          key={operation.id}
          operation={operation}
          detail={detail}
          busy={action.isPending}
          act={(next) => action.mutate({ id: operation.id, action: next })}
        />
      ))}
      {before || list.data?.nextBefore ? (
        <nav className="team-task-controls" aria-label="运营记录分页">
          {before ? <button onClick={() => setBefore(undefined)}>返回最新</button> : null}
          {list.data?.nextBefore ? (
            <button onClick={() => setBefore(list.data?.nextBefore)}>更早记录</button>
          ) : null}
        </nav>
      ) : null}
    </section>
  );
}
