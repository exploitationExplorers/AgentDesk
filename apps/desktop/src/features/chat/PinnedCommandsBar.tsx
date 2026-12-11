import { Button, Input } from "@agentdesk/ui";
import { Clock, Plus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "../../lib/toast";
import { useSuperbench } from "../../stores/superbench";

export function PinnedCommandsBar({
  disabled,
  onRunPrompt,
}: {
  disabled?: boolean;
  onRunPrompt: (prompt: string) => void;
}) {
  const commands = useSuperbench((s) => s.pinnedCommands);
  const addCommand = useSuperbench((s) => s.addCommand);
  const removeCommand = useSuperbench((s) => s.removeCommand);
  const addScheduled = useSuperbench((s) => s.addScheduled);

  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [prompt, setPrompt] = useState("");

  function handleSaveCommand() {
    if (!label.trim() || !prompt.trim()) return;
    addCommand(label, prompt);
    setLabel("");
    setPrompt("");
    setAdding(false);
    toast("已固定快捷命令（最多展示 3 条）", { tone: "success" });
  }

  function handleQuickSchedule() {
    const firstPrompt = commands[0]?.prompt ?? "额度恢复后自动继续执行未完成任务";
    addScheduled(firstPrompt, "额度恢复后自动执行");
    toast("已加入预约队列，可在首页总览查看", { tone: "info" });
  }

  return (
    <div className="mb-2 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-medium text-subtle">快捷命令：</span>
        {commands.slice(0, 3).map((cmd) => (
          <span
            key={cmd.id}
            className="group inline-flex items-center rounded-full border border-border bg-surface/80 pl-2.5 pr-1 text-[11.5px] font-medium text-fg backdrop-blur-md transition-all hover:border-brand/45"
          >
            <button
              type="button"
              disabled={disabled}
              onClick={() => onRunPrompt(cmd.prompt)}
              className="py-1 pr-1 text-left transition-colors hover:text-brand disabled:opacity-50"
              title={cmd.prompt}
            >
              {cmd.label}
            </button>
            <button
              type="button"
              aria-label={`移除快捷命令 ${cmd.label}`}
              onClick={() => removeCommand(cmd.id)}
              className="rounded-full p-0.5 text-subtle opacity-0 transition-opacity hover:bg-surface-2 hover:text-fg group-hover:opacity-100"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <button
          type="button"
          onClick={() => setAdding((v) => !v)}
          className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2.5 py-1 text-[11px] text-muted transition-colors hover:border-brand/45 hover:text-brand"
        >
          <Plus className="h-3 w-3" />
          固定命令
        </button>
        <button
          type="button"
          onClick={handleQuickSchedule}
          className="ml-auto inline-flex items-center gap-1 rounded-full border border-border bg-surface/75 px-2.5 py-1 text-[11px] font-medium text-muted transition-colors hover:border-brand/45 hover:text-brand"
          title="将任务预约到额度恢复后自动执行"
        >
          <Clock className="h-3 w-3 text-brand" />
          预约执行
        </button>
      </div>

      {adding ? (
        <div className="lb-glass flex flex-wrap items-center gap-2 rounded-2xl p-2">
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="按钮名（如：🔍 查性能）"
            className="h-8 w-36 text-[12px]"
          />
          <Input
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="点击后自动发送的完整指令…"
            className="h-8 min-w-[180px] flex-1 text-[12px]"
          />
          <Button size="sm" variant="primary" onClick={handleSaveCommand}>
            保存
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
            取消
          </Button>
        </div>
      ) : null}
    </div>
  );
}
