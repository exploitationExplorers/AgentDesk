import { useRef, useState, type FormEvent } from "react";
import { Activity, ArrowRight } from "lucide-react";
import { LoadingRows } from "./LoadingRows";
import type { RunEventRecord } from "@agentdesk/shared";
import { requestId, type CloudTaskSnapshot } from "../../lib/cloud-api";
import { Back, Button, Notice, Status } from "./components";
import { displayTime, useOnline } from "./hooks";

export function TaskView({
  snapshot,
  events,
  streamState,
  loading,
  onBack,
  onRefresh,
  onFollowup,
  onCancel,
}: {
  snapshot?: CloudTaskSnapshot;
  events: RunEventRecord[];
  streamState: "connected" | "reconnecting" | null;
  loading: boolean;
  onBack: () => void;
  onRefresh: () => void;
  onFollowup: (message: string, clientRequestId: string) => Promise<boolean>;
  onCancel: () => Promise<unknown>;
}) {
  const online = useOnline();
  const [followup, setFollowup] = useState("");
  const [busy, setBusy] = useState(false);
  const task = snapshot?.task;
  const followupRequest = useRef({ message: "", id: "" });
  const run = snapshot?.run ?? snapshot?.runs?.at(-1);
  const resolved = events;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!followup.trim() || busy) return;
    setBusy(true);
    const message = followup.trim();
    if (followupRequest.current.message !== message)
      followupRequest.current = { message, id: requestId() };
    try {
      if (await onFollowup(message, followupRequest.current.id)) {
        setFollowup("");
        followupRequest.current = { message: "", id: "" };
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Back onClick={onBack}>全部任务</Back>
      {loading && !task ? (
        <LoadingRows count={2} />
      ) : task ? (
        <>
          <div className="m-detail-title">
            <div>
              <span className="m-overline">TASK · {task.id.slice(0, 8)}</span>
              <h2>{task.title}</h2>
            </div>
            <button className="m-icon-button" aria-label="刷新任务" onClick={onRefresh}>
              <Activity size={18} />
            </button>
          </div>
          <div className="m-detail-meta">
            <Status value={run?.status ?? task.status} />
            <span>创建于 {displayTime(task.createdAt)}</span>
            {streamState && (
              <span className={`m-stream-state ${streamState}`}>
                {streamState === "connected" ? "实时同步" : "正在重连"}
              </span>
            )}
          </div>
          <section className="m-detail-section">
            <h3>任务目标</h3>
            <p className="m-goal">{task.goal}</p>
          </section>
          {run?.resultError && <Notice error>{run.resultError}</Notice>}
          {run?.resultText && (
            <section className="m-detail-section">
              <h3>执行结果</h3>
              <pre className="m-output">{run.resultText}</pre>
            </section>
          )}
          <section className="m-detail-section">
            <h3>
              执行时间线 <span>{resolved.length}</span>
            </h3>
            {resolved.length ? (
              <div className="m-timeline">
                {resolved
                  .slice(-30)
                  .reverse()
                  .map((event) => (
                    <div className="m-timeline-event" key={event.seq}>
                      <span className="m-timeline-dot" />
                      <div>
                        <strong>{event.event.type.replaceAll("_", " ")}</strong>
                        <small>
                          #{event.seq} · {displayTime(event.createdAt)}
                        </small>
                        {"status" in event.event && <small>{String(event.event.status)}</small>}
                      </div>
                    </div>
                  ))}
              </div>
            ) : (
              <div className="m-subtle-empty">执行中的新进度会实时出现在这里。</div>
            )}
          </section>
          {snapshot.approvals?.some((item) => item.approval.status === "pending") && (
            <Notice>此任务有待处理审批，请切换到“审批”完成审核。</Notice>
          )}
          <form className="m-followup" onSubmit={(event) => void submit(event)}>
            <label className="m-field">
              <span>继续指示</span>
              <textarea
                rows={3}
                value={followup}
                onChange={(event) => setFollowup(event.target.value)}
                placeholder="补充说明或继续修复方向"
              />
            </label>
            <div className="m-follow-actions">
              <Button type="submit" busy={busy} disabled={!online || !followup.trim()}>
                继续任务 <ArrowRight size={16} />
              </Button>
              {run && ["queued", "running"].includes(run.status) && (
                <Button variant="danger" disabled={!online} onClick={() => void onCancel()}>
                  停止执行
                </Button>
              )}
            </div>
          </form>
        </>
      ) : (
        <Notice error>暂时无法加载任务详情。</Notice>
      )}
    </>
  );
}
