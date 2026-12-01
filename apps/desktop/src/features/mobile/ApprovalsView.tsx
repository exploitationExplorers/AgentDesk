import { useRef, useState } from "react";
import { ArrowRight, CircleAlert, ShieldCheck } from "lucide-react";
import { LoadingRows } from "./LoadingRows";
import type { RemoteApprovalDecision } from "@agentdesk/shared";
import type { CloudApi } from "../../lib/cloud-api";
import {
  cloudPath,
  errorMessage,
  requestId,
  type CloudApproval,
  type CloudHost,
} from "../../lib/cloud-api";
import { Button, Empty, Notice, Status } from "./components";
import { displayTime, useOnline } from "./hooks";
import { record } from "./mobile-json";

export function ApprovalsView({
  api,
  host,
  approvals,
  loading,
  busy,
  onResolved,
}: {
  api: CloudApi;
  host: CloudHost | null;
  approvals: CloudApproval[];
  loading: boolean;
  busy: boolean;
  onResolved: () => void;
}) {
  const [resolving, setResolving] = useState(false);
  const decisions = useRef(new Map<string, RemoteApprovalDecision>());
  const pending = approvals.filter(({ approval }) => approval.status === "pending");
  const resolve = async (item: CloudApproval, approved: boolean) => {
    if (resolving) return;
    const key = `${item.approval.id}:${item.context.version}:${approved}`;
    const decision = decisions.current.get(key) ?? {
      clientRequestId: requestId(),
      version: item.context.version,
      actionDigest: item.context.actionDigest,
      approved,
    };
    decisions.current.set(key, decision);
    setResolving(true);
    try {
      await api.request(
        cloudPath("hosts", item.context.hostId, "approvals", item.approval.id, "resolve"),
        decision,
      );
      onResolved();
    } catch (error) {
      window.dispatchEvent(new CustomEvent("cloud-error", { detail: errorMessage(error) }));
    } finally {
      setResolving(false);
    }
  };
  return (
    <>
      <p className="m-view-desc">先了解操作内容，再决定是否继续。</p>
      {host && (
        <div className="m-approval-context">
          <ShieldCheck size={17} />
          <span>审批操作将绑定到 {host.name}</span>
        </div>
      )}
      {loading ? (
        <LoadingRows count={2} />
      ) : pending.length ? (
        <div className="m-approval-list">
          {pending.map((item) => (
            <ApprovalCard
              key={item.approval.id}
              item={item}
              busy={busy || resolving}
              onDecision={resolve}
            />
          ))}
        </div>
      ) : (
        <Empty title="当前没有待审批操作">有风险的文件、Git 和计划操作会先在此等待你的决定。</Empty>
      )}
      <details className="m-past-approvals">
        <summary>
          已处理的审批 <span>{approvals.length - pending.length}</span>
        </summary>
        {approvals
          .filter(({ approval }) => approval.status !== "pending")
          .slice(0, 8)
          .map((item) => (
            <div key={item.approval.id} className="m-past-row">
              <span>{item.approval.title}</span>
              <Status value={item.approval.status} />
            </div>
          ))}
      </details>
    </>
  );
}

function ApprovalCard({
  item,
  busy,
  onDecision,
}: {
  item: CloudApproval;
  busy: boolean;
  onDecision: (item: CloudApproval, approved: boolean) => void;
}) {
  const approval = item.approval;
  const context = item.context;
  const payload = record(approval.payload);
  const online = useOnline();
  const expired = Date.parse(context.expiresAt) <= Date.now();
  const paths = [
    payload.path,
    payload.targetPath,
    ...(Array.isArray(payload.paths) ? payload.paths : []),
    ...(Array.isArray(payload.files) ? payload.files : []),
  ].filter((value): value is string => typeof value === "string");
  return (
    <article className="m-approval-card">
      <div className="m-approval-top">
        <span className="m-risk">
          <CircleAlert size={14} />
          {approval.risk === "dangerous"
            ? "高风险操作"
            : approval.risk === "confirm"
              ? "需要确认"
              : "安全操作"}
        </span>
        <span className="m-expiry">有效至 {displayTime(context.expiresAt)}</span>
      </div>
      <h3>{approval.title}</h3>
      <p className="m-approval-description">{approval.detail}</p>
      {paths.length > 0 && (
        <div className="m-approval-paths">
          <span>受影响路径</span>
          {paths.slice(0, 8).map((path) => (
            <code key={path}>{path}</code>
          ))}
        </div>
      )}
      <div className="m-approval-paths">
        <span>宿主 / 项目 / 工作区</span>
        <code>
          {context.hostId} / {context.projectId} / {context.workspaceId}
        </code>
        <span>动作：{context.action}</span>
      </div>
      {typeof payload.diff === "string" && <pre className="m-diff">{payload.diff}</pre>}
      <details>
        <summary className="m-inline-action">查看完整动作参数</summary>
        <pre className="m-output">{JSON.stringify(approval.payload, null, 2)}</pre>
      </details>
      <div className="m-approval-binding">
        <span>版本 {context.version}</span>
        <code>{context.actionDigest.slice(0, 18)}…</code>
      </div>
      {expired && <Notice error>此审批已过期，请刷新任务并重新发起。</Notice>}
      <div className="m-approval-buttons">
        <Button
          variant="secondary"
          busy={busy}
          disabled={!online || expired}
          onClick={() => onDecision(item, false)}
        >
          拒绝
        </Button>
        <Button busy={busy} disabled={!online || expired} onClick={() => onDecision(item, true)}>
          批准并继续 <ArrowRight size={15} />
        </Button>
      </div>
    </article>
  );
}
