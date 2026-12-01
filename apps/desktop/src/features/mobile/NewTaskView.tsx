import { useRef, useState, type FormEvent } from "react";
import { ArrowRight, Check, Code2, ShieldCheck, Sparkles } from "lucide-react";
import type { RemoteTaskInput } from "@agentdesk/shared";
import {
  requestId,
  type CloudHost,
  type CloudProject,
  type CloudExecutor,
} from "../../lib/cloud-api";
import { Back, Button, Notice } from "./components";
import { useOnline } from "./hooks";

export function NewTaskView({
  host,
  project,
  executors,
  onBack,
  onSubmit,
}: {
  host: CloudHost | null;
  project: CloudProject | null;
  executors: CloudExecutor[];
  onBack: () => void;
  onSubmit: (input: RemoteTaskInput) => Promise<boolean>;
}) {
  const online = useOnline();
  const available = executors.filter((item) => item.available);
  const [goal, setGoal] = useState("");
  const [executor, setExecutor] = useState<"native-bot" | "codex">("native-bot");
  const [busy, setBusy] = useState(false);
  const submission = useRef({ fingerprint: "", id: "" });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!project || busy) return;
    setBusy(true);
    const fingerprint = JSON.stringify({
      goal: goal.trim(),
      executor,
      workspaceId: project.workspaceId,
    });
    if (submission.current.fingerprint !== fingerprint)
      submission.current = { fingerprint, id: requestId() };
    try {
      await onSubmit({
        clientRequestId: submission.current.id,
        goal: goal.trim(),
        executor,
        workspaceMode: "existing",
        workspaceId: project.workspaceId,
        requiresPlanApproval: true,
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Back onClick={onBack} />
      <div className="m-form-title">
        <span className="m-overline">NEW TASK</span>
        <h2>给项目一个目标。</h2>
        <p>任务会在选定的宿主上持久执行，即使手机断开也不会停止。</p>
      </div>
      {!project && <Notice error>请先选择项目，再创建任务。</Notice>}
      <form className="m-form" onSubmit={(event) => void submit(event)}>
        <div className="m-context-line">
          <span>{host?.name ?? "未选择宿主"}</span>
          <ArrowRight size={14} />
          <span>{project?.name ?? "未选择项目"}</span>
        </div>
        <label className="m-field">
          <span>你想完成什么？</span>
          <textarea
            required
            minLength={1}
            maxLength={32000}
            rows={7}
            value={goal}
            onChange={(event) => setGoal(event.target.value)}
            placeholder="例如：检查登录流程，修复失败的单元测试，并说明改动内容。"
          />
          <small>{goal.length} / 32,000</small>
        </label>
        <fieldset className="m-fieldset">
          <legend>执行器</legend>
          {available.length ? (
            <div className="m-choice-grid">
              {available.map((item) => (
                <label
                  key={item.id}
                  className={`m-choice${executor === item.id ? " is-selected" : ""}`}
                >
                  <input
                    type="radio"
                    name="executor"
                    value={item.id}
                    checked={executor === item.id}
                    onChange={() => setExecutor(item.id)}
                  />
                  <span className="m-choice-icon">
                    {item.id === "codex" ? <Code2 size={19} /> : <Sparkles size={19} />}
                  </span>
                  <span>
                    <strong>{item.id === "codex" ? "Codex" : "Bot"}</strong>
                    <small>{item.id === "codex" ? "独立编码会话" : "AgentDesk 助手"}</small>
                  </span>
                  <span className="m-choice-check">
                    <Check size={14} />
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <div className="m-subtle-empty">当前宿主没有已配置的执行器，请先在设置中完成配置。</div>
          )}
        </fieldset>
        {executors
          .filter((item) => !item.available)
          .map((item) => (
            <Notice key={item.id}>
              {item.id === "codex" ? "Codex" : "Bot"} 暂不可用：{item.reason || "此宿主尚未启用"}
            </Notice>
          ))}
        <div className="m-form-callout">
          <ShieldCheck size={16} />
          <span>开始执行前会要求确认计划。危险操作仍须单独审批。</span>
        </div>
        <Button
          className="m-wide-action"
          type="submit"
          busy={busy}
          disabled={
            !online || !project || !available.some((item) => item.id === executor) || !goal.trim()
          }
        >
          <Sparkles size={17} />
          提交任务
        </Button>
      </form>
    </>
  );
}
