import { Link } from "@tanstack/react-router";
import { Badge, Button, Dialog, cn } from "@agentdesk/ui";
import { Check, Copy, ExternalLink, Globe, Laptop, Users } from "lucide-react";
import { useState } from "react";
import { readTeamSessions } from "../team/team-api";

const REMOTE_ROLES = [
  { id: "pm", label: "产品经理 Agent", hint: "负责 PRD 拆解、需求澄清与验收标准" },
  { id: "backend", label: "后端研发 Agent", hint: "负责接口契约、数据库迁移与性能审查" },
  { id: "frontend", label: "前端工程 Agent", hint: "负责组件架构、交互动效与多端适配" },
  { id: "qa", label: "QA 测试 Agent", hint: "负责边界用例、回归验证与上线把关" },
] as const;

export function CrossDeviceInviteDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [roleId, setRoleId] = useState<(typeof REMOTE_ROLES)[number]["id"]>("backend");
  const [copied, setCopied] = useState(false);
  const sessions = readTeamSessions();
  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://team.example.com";
  const selectedRole = REMOTE_ROLES.find((r) => r.id === roleId) ?? REMOTE_ROLES[1];

  const pairCmd = `agentdesk team pair --server ${origin} --role "${selectedRole.label}"`;

  function copyCommand() {
    void navigator.clipboard.writeText(pairCmd);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="拉入跨设备成员 Agent"
      description="邀请产品、后端或测试同事连接各自电脑上的 Claude Code / Codex / Cursor 进入同一个项目群聊，API Key 始终留在各自本机。"
    >
      <div className="grid min-w-0 gap-4">
        <div className="min-w-0">
          <div className="mb-2 text-[12px] font-semibold text-fg">1. 选择要拉入的跨设备角色</div>
          <div className="grid grid-cols-2 gap-2">
            {REMOTE_ROLES.map((role) => (
              <button
                key={role.id}
                type="button"
                onClick={() => setRoleId(role.id)}
                className={cn(
                  "rounded-xl border p-2.5 text-left transition-all",
                  roleId === role.id
                    ? "border-brand bg-brand/10 shadow-xs"
                    : "border-border bg-surface-2/60 hover:border-border",
                )}
              >
                <div className="text-[12.5px] font-semibold text-fg">{role.label}</div>
                <div className="mt-0.5 text-[11px] leading-4 text-muted">{role.hint}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="min-w-0">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-[12px] font-semibold text-fg">
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Laptop className="h-3.5 w-3.5 shrink-0 text-brand" />
              <span className="truncate">2. 发送给同事在终端执行配对</span>
            </span>
            <Badge tone="success" className="shrink-0">
              API Key 不离本机
            </Badge>
          </div>
          <div className="flex min-w-0 items-center gap-2 overflow-hidden rounded-xl border border-border bg-surface-2/80 p-2.5 font-mono text-[11.5px] text-fg">
            <code className="block min-w-0 flex-1 truncate">{pairCmd}</code>
            <Button size="sm" variant="secondary" className="shrink-0" onClick={copyCommand}>
              {copied ? (
                <Check className="h-3.5 w-3.5 text-success" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copied ? "已复制" : "复制"}
            </Button>
          </div>
        </div>

        <div className="rounded-xl border border-border/80 bg-surface-2/45 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12.5px] font-semibold text-fg">
              <Globe className="h-4 w-4 text-brand" />
              <span>已加入的跨设备团队项目群 ({sessions.length})</span>
            </div>
            <Button size="sm" variant="primary" asChild onClick={() => onOpenChange(false)}>
              <Link to="/team" search={{}}>
                <Users className="h-3.5 w-3.5" />
                进入跨设备团队群
                <ExternalLink className="h-3 w-3" />
              </Link>
            </Button>
          </div>
          <p className="mt-1.5 text-[11.5px] leading-5 text-muted">
            在跨设备团队群中，可生成 24 小时单次成员邀请链接，让产品、后端同事各自配对本机 Agent
            参与群聊讨论、领取任务与 Git worktree 交付。
          </p>
        </div>
      </div>
    </Dialog>
  );
}
