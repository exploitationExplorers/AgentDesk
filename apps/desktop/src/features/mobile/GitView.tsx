import { useRef, useState } from "react";
import {
  ArrowDownToLine,
  Check,
  Code2,
  GitBranch,
  GitCommitHorizontal,
  GitCompareArrows,
} from "lucide-react";
import { LoadingRows } from "./LoadingRows";
import type { RemoteApprovalDecision } from "@agentdesk/shared";
import type { CloudApi } from "../../lib/cloud-api";
import { cloudPath, errorMessage, requestId, type CloudProject } from "../../lib/cloud-api";
import { Back, Button, Empty, Notice, Status } from "./components";
import { displayTime, useCloudQuery, useOnline } from "./hooks";
import { record, str, type JsonRecord } from "./mobile-json";

export function GitView({
  api,
  hostId,
  project,
  busy,
  onAction,
  onBack,
}: {
  api: CloudApi;
  hostId: string;
  project: CloudProject;
  busy: boolean;
  onAction: (action: () => Promise<unknown>, success: string) => Promise<boolean>;
  onBack: () => void;
}) {
  const statusQuery = useCloudQuery<{
    head: string;
    branch: string;
    files: Array<{
      path: string;
      previousPath: string | null;
      indexStatus: string;
      worktreeStatus: string;
      kind: string;
    }>;
  }>(api, cloudPath("hosts", hostId, "projects", project.id, "git", "status"));
  const [files, setFiles] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<JsonRecord | null>(null);
  const [previewKind, setPreviewKind] = useState<"commit" | "push">("commit");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [remote, setRemote] = useState("origin");
  const [targetRef, setTargetRef] = useState("");
  const [outcome, setOutcome] = useState<JsonRecord | null>(null);
  const attempts = useRef(new Map<string, { approval: string; execute: string }>());
  const online = useOnline();
  const base = cloudPath("hosts", hostId, "projects", project.id, "git");
  const previewGit = async () => {
    if (!files.length || !message.trim()) {
      setError("请选择文件并填写提交说明。");
      return;
    }
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      const response = await api.request<unknown>(
        `${base}/preview`,
        { clientRequestId: requestId(), kind: "commit", files, message },
        "POST",
      );
      const operation = record(response).operation;
      const result = operation ? record(operation).result : record(response).result;
      setPreview(result ? record(result) : record(response));
      setPreviewKind("commit");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };
  const previewPush = async () => {
    const ref =
      targetRef ||
      (statusQuery.data?.branch.startsWith("refs/heads/")
        ? statusQuery.data.branch
        : `refs/heads/${statusQuery.data?.branch ?? ""}`);
    if (!remote.trim() || !ref.startsWith("refs/heads/") || ref === "refs/heads/") {
      setError("请填写明确的远端名称和目标分支 ref。");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const response = await api.request<unknown>(
        `${base}/preview`,
        { clientRequestId: requestId(), kind: "push", remote: remote.trim(), ref },
        "POST",
      );
      const operation = record(response).operation;
      const result = operation ? record(operation).result : record(response).result;
      setPreview(result ? record(result) : record(response));
      setPreviewKind("push");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };
  const approveAndExecute = async () => {
    const result = record(preview);
    if (
      typeof result.previewId !== "string" ||
      typeof result.approvalId !== "string" ||
      typeof result.version !== "number" ||
      typeof result.actionDigest !== "string"
    ) {
      setError("预览缺少绑定审批所需的字段，请重新生成预览。");
      return;
    }
    const attempt = attempts.current.get(result.previewId) ?? {
      approval: requestId(),
      execute: requestId(),
    };
    attempts.current.set(result.previewId, attempt);
    const approval: RemoteApprovalDecision = {
      clientRequestId: attempt.approval,
      version: result.version,
      actionDigest: result.actionDigest,
      approved: true,
    };
    const action = previewKind;
    const endpoint = `${base}/${action}`;
    const body = {
      clientRequestId: attempt.execute,
      previewId: result.previewId,
      approvalId: result.approvalId,
      version: result.version,
      actionDigest: result.actionDigest,
    };
    const approvalPath = cloudPath("hosts", hostId, "approvals", result.approvalId, "resolve");
    await onAction(async () => {
      await api.request(approvalPath, approval);
      const response = await api.request<unknown>(endpoint, body);
      const operation = record(record(response).operation);
      setOutcome(operation);
      if (operation.status === "succeeded") {
        setPreview(null);
        setFiles([]);
        statusQuery.refresh();
      }
    }, "Git 操作已返回，请查看执行结果。");
  };
  const previewRecord = record(preview);
  const changedFiles = Array.isArray(previewRecord.files) ? previewRecord.files : [];
  const diff = str(previewRecord.diff);
  return (
    <>
      <Back onClick={onBack} />
      <div className="m-form-title">
        <span className="m-overline">GIT · {project.name}</span>
        <h2>审阅变更，再决定是否提交。</h2>
        <p>先选出文件，再检查完整 diff。预览绑定当前分支、内容和远端。</p>
      </div>
      <form
        className="m-form"
        onSubmit={(event) => {
          event.preventDefault();
          void previewGit();
        }}
      >
        <label className="m-field">
          <span>提交说明</span>
          <input
            value={message}
            maxLength={500}
            onChange={(event) => {
              setMessage(event.target.value);
              setPreview(null);
            }}
            placeholder="简述这次改动"
          />
        </label>
        <div className="m-changes-title">
          <span>
            工作区改动 <small>{statusQuery.data?.files.length ?? 0}</small>
          </span>
          <span>HEAD {statusQuery.data?.head.slice(0, 10) ?? "--"}</span>
        </div>
        {statusQuery.loading ? (
          <LoadingRows count={2} />
        ) : statusQuery.error ? (
          <Notice error>{statusQuery.error}</Notice>
        ) : statusQuery.data?.files.length ? (
          <div className="m-change-list">
            {statusQuery.data.files.map((file) => (
              <label key={file.path} className="m-change-row">
                <input
                  type="checkbox"
                  checked={files.includes(file.path)}
                  onChange={(event) => {
                    setFiles((previous) =>
                      event.target.checked
                        ? [...previous, file.path]
                        : previous.filter((path) => path !== file.path),
                    );
                    setPreview(null);
                  }}
                />
                <span>
                  <strong>{file.path}</strong>
                  {file.previousPath && <small>来自 {file.previousPath}</small>}
                  <small>
                    {file.kind} · index {file.indexStatus} · worktree {file.worktreeStatus}
                  </small>
                </span>
              </label>
            ))}
          </div>
        ) : (
          <div className="m-subtle-empty">
            状态服务未提供改动文件，或工作区当前没有变更。请刷新状态后再选择提交范围。
          </div>
        )}
        {statusQuery.data?.files.length ? (
          <button
            className="m-text-button m-select-all"
            type="button"
            onClick={() => {
              setFiles((previous) =>
                previous.length === statusQuery.data?.files.length
                  ? []
                  : (statusQuery.data?.files.map((file) => file.path) ?? []),
              );
              setPreview(null);
            }}
          >
            {files.length === statusQuery.data.files.length ? "取消全选" : "选择所有改动"}
          </button>
        ) : null}
        <Button
          variant="secondary"
          type="submit"
          busy={loading}
          disabled={!online || !files.length || !message.trim()}
        >
          <GitCompareArrows size={17} />
          生成 Git 预览 · {files.length}
        </Button>
      </form>
      <section className="m-detail-section">
        <h3>单独推送已提交内容</h3>
        <form
          className="m-form"
          onSubmit={(event) => {
            event.preventDefault();
            void previewPush();
          }}
        >
          <label className="m-field">
            <span>远端名称</span>
            <input
              required
              value={remote}
              onChange={(event) => {
                setRemote(event.target.value);
                setPreview(null);
              }}
            />
          </label>
          <label className="m-field">
            <span>目标分支 ref</span>
            <input
              required
              value={
                targetRef ||
                (statusQuery.data?.branch.startsWith("refs/heads/")
                  ? statusQuery.data.branch
                  : `refs/heads/${statusQuery.data?.branch ?? ""}`)
              }
              onChange={(event) => {
                setTargetRef(event.target.value);
                setPreview(null);
              }}
            />
          </label>
          <Button
            variant="secondary"
            type="submit"
            busy={loading}
            disabled={!online || !statusQuery.data}
          >
            <ArrowDownToLine size={16} />
            预览推送
          </Button>
        </form>
      </section>
      {outcome && (
        <section className="m-git-preview">
          <div className="m-preview-head">
            <strong>Git 执行结果</strong>
            <Status value={str(outcome.status, "needs_reconciliation")} />
          </div>
          <pre className="m-output">{JSON.stringify(outcome.result, null, 2)}</pre>
          {outcome.status !== "succeeded" && (
            <Notice>结果尚未确认。请查询此操作，避免重复创建新的提交请求。</Notice>
          )}
        </section>
      )}
      {error && <Notice error>{error}</Notice>}
      {preview && (
        <section className="m-git-preview">
          <div className="m-preview-head">
            <span>
              <GitBranch size={16} />
              {str(previewRecord.branch, previewKind === "push" ? "推送预览" : "当前分支")}
            </span>
            {typeof previewRecord.remote === "string" && (
              <span>
                {previewRecord.remote}/{str(previewRecord.ref)}
              </span>
            )}
          </div>
          <div className="m-preview-state">
            <span>
              HEAD{" "}
              <code>
                {str(previewRecord.state && record(previewRecord.state).head).slice(0, 10)}
              </code>
            </span>
            <span>预览有效至 {displayTime(str(previewRecord.expiresAt))}</span>
          </div>
          {previewKind === "commit" ? (
            changedFiles.length ? (
              <div className="m-diff-files">
                {changedFiles.map((value, index) => {
                  const file =
                    typeof value === "string"
                      ? value
                      : str(record(value).path, `文件 ${index + 1}`);
                  return (
                    <div key={`${file}-${index}`}>
                      <span>
                        <Code2 size={14} />
                        {file}
                      </span>
                      <Check size={15} className="m-included-file" aria-label="已包含在预览" />
                    </div>
                  );
                })}
              </div>
            ) : (
              <Empty title="没有可提交的变更" />
            )
          ) : (
            <div className="m-diff-files">
              {(Array.isArray(previewRecord.commits) ? previewRecord.commits : []).map(
                (value, index) => (
                  <div key={index}>
                    <span>
                      <GitCommitHorizontal size={14} />
                      {str(record(value).subject, "待推送提交")}
                    </span>
                    <code>{str(record(value).sha).slice(0, 9)}</code>
                  </div>
                ),
              )}
            </div>
          )}
          {diff && (
            <pre className="m-diff">
              <code>{diff}</code>
            </pre>
          )}
          {typeof previewRecord.previewId === "string" && (
            <div className="m-approval-buttons">
              {previewKind === "commit" ? (
                <Button
                  variant="secondary"
                  busy={busy}
                  disabled={!online || Date.parse(str(previewRecord.expiresAt)) <= Date.now()}
                  onClick={() => void approveAndExecute()}
                >
                  <GitCommitHorizontal size={16} />
                  批准并提交
                </Button>
              ) : (
                <Button
                  variant="danger"
                  busy={busy}
                  disabled={!online || Date.parse(str(previewRecord.expiresAt)) <= Date.now()}
                  onClick={() => void approveAndExecute()}
                >
                  <ArrowDownToLine size={16} />
                  批准并推送
                </Button>
              )}
            </div>
          )}
        </section>
      )}
    </>
  );
}
