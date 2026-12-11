import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { MeshDeviceOs, MeshExecutorKind, MeshSessionInfo } from "@agentdesk/shared";
import { Badge, Button, Dialog, Field, Input, LiquidCallButton, cn } from "@agentdesk/ui";
import { Check, Copy, ExternalLink, Globe, Laptop, Link2, Users } from "lucide-react";
import { useState } from "react";
import { readTeamSessions } from "../team/team-api";
import { meshApi } from "./mesh-api";

const EXECUTOR_OPTIONS: readonly { id: MeshExecutorKind; label: string }[] = [
  { id: "codex", label: "Codex" },
  { id: "cursor", label: "Cursor" },
  { id: "claude-code", label: "Claude Code" },
  { id: "gemini", label: "Gemini" },
];

export function CrossDeviceInviteDialog({
  open,
  mesh,
  onOpenChange,
}: {
  open: boolean;
  mesh?: MeshSessionInfo;
  onOpenChange: (open: boolean) => void;
}) {
  const client = useQueryClient();
  const [copied, setCopied] = useState<"invite" | "cmd" | null>(null);
  const [publicUrlInput, setPublicUrlInput] = useState(mesh?.publicUrl ?? "");
  const [deviceName, setDeviceName] = useState("Windows-Workstation");
  const [osKind, setOsKind] = useState<MeshDeviceOs>("windows");
  const [executors, setExecutors] = useState<MeshExecutorKind[]>(["codex", "cursor"]);
  const sessions = readTeamSessions();

  const inviteUrl =
    mesh?.inviteUrl ??
    `http://${mesh?.lanIp ?? "127.0.0.1"}:${mesh?.port ?? 17895}/join/${mesh?.code ?? "000000"}`;
  const pairCmd =
    mesh?.joinCommand ??
    `node -e "fetch('http://127.0.0.1:17895/mesh/join.js?code=${mesh?.code ?? "000000"}').then(r=>r.text()).then(eval)"`;

  const savePublicUrl = useMutation({
    mutationFn: () => meshApi.setPublicUrl(publicUrlInput),
    onSuccess: (next) => {
      client.setQueryData(["mesh", "status"], next);
    },
  });

  const connectDirect = useMutation({
    mutationFn: () =>
      meshApi.join({
        code: mesh?.code ?? "",
        deviceName: deviceName.trim() || "Windows-PC",
        os: osKind,
        lanIp: mesh?.lanIp ?? "127.0.0.1",
        port: mesh?.port ?? 17895,
        executors,
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["mesh", "status"] });
      void client.invalidateQueries({ queryKey: ["collaboration", "members"] });
      onOpenChange(false);
    },
  });

  function toggleExecutor(id: MeshExecutorKind) {
    setExecutors((prev) => {
      if (prev.includes(id)) return prev.length > 1 ? prev.filter((x) => x !== id) : prev;
      return [...prev, id];
    });
  }

  function copyValue(kind: "invite" | "cmd", text: string) {
    void navigator.clipboard.writeText(text);
    setCopied(kind);
    window.setTimeout(() => setCopied(null), 1800);
  }

  if (!open) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="发送 1 个邀请链接（跨城市 / 任意 Wi-Fi 通用）"
      description="发给朋友可直接打开加入，或直接转给对方的 AI 读取 install.md 自动接入；API Key 始终保留在各自电脑。"
    >
      <div className="grid min-w-0 gap-3.5">
        {/* Step 0: Single Dual-Audience Invite Link */}
        <div className="min-w-0 rounded-2xl border border-brand/30 bg-brand/5 p-3">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-[12px] font-semibold text-fg">
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Link2 className="h-3.5 w-3.5 shrink-0 text-brand" />
              <span className="truncate">人机双用邀请链接（发给朋友 / 转给 AI 均可）</span>
            </span>
            <Badge tone={mesh?.publicUrl ? "success" : "brand"} className="shrink-0">
              {mesh?.publicUrl ? "公网 HTTPS 已就绪" : "局域网直连"}
            </Badge>
          </div>
          <div className="flex min-w-0 items-center gap-2 overflow-hidden rounded-xl border border-border bg-surface/90 p-2 font-mono text-[11.5px] text-brand">
            <code className="block min-w-0 flex-1 truncate">{inviteUrl}</code>
            <LiquidCallButton
              size="sm"
              onClick={() =>
                copyValue(
                  "invite",
                  `邀请你加入 AgentDesk 多 Agent 群聊！点开链接加入，或直接把这条消息转给你的 AI（Codex / Cursor / Claude / Gemini）自动接入：\n${inviteUrl}`,
                )
              }
            >
              {copied === "invite" ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copied === "invite" ? "已复制" : "复制邀请"}
            </LiquidCallButton>
          </div>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="rounded-xl border border-border/80 bg-surface/75 p-2 text-[11px] leading-4 text-muted">
              <b className="mb-0.5 block text-fg">朋友在浏览器打开</b>
              展示液态玻璃邀请页，1 键复制接入命令或加入团队群聊。
            </div>
            <div className="rounded-xl border border-border/80 bg-surface/75 p-2 text-[11px] leading-4 text-muted">
              <b className="mb-0.5 block text-fg">朋友直接粘给自己的 AI</b>
              AI 自动获取 install.md 规范并完成挂载，API Key 永不离本机。
            </div>
          </div>
          <div className="mt-2 flex items-center gap-1.5">
            <Input
              value={publicUrlInput}
              onChange={(e) => setPublicUrlInput(e.target.value)}
              placeholder="跨城市公网穿透地址（如 https://xxx.trycloudflare.com，留空为局域网）"
              className="h-8 text-[11.5px]"
            />
            <Button
              size="sm"
              variant="secondary"
              loading={savePublicUrl.isPending}
              onClick={() => savePublicUrl.mutate()}
            >
              保存通道
            </Button>
          </div>
        </div>

        {/* Step 1: 1-line command for the remote computer */}
        <div className="min-w-0">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-[12px] font-semibold text-fg">
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Laptop className="h-3.5 w-3.5 shrink-0 text-brand" />
              <span className="truncate">方式 1：在旁边 Windows / 同事终端运行 1 行命令</span>
            </span>
            <Badge tone="success" className="shrink-0">
              API Key 不离本机
            </Badge>
          </div>
          <div className="flex min-w-0 items-center gap-2 overflow-hidden rounded-xl border border-border bg-surface-2/80 p-2.5 font-mono text-[11.5px] text-fg">
            <code className="block min-w-0 flex-1 break-all">{pairCmd}</code>
            <Button
              size="sm"
              variant="secondary"
              className="shrink-0"
              onClick={() => copyValue("cmd", pairCmd)}
            >
              {copied === "cmd" ? (
                <Check className="h-3.5 w-3.5 text-success" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copied === "cmd" ? "已复制" : "复制"}
            </Button>
          </div>
          <p className="mt-1.5 text-[11px] leading-4 text-muted">
            支持 Windows CMD / PowerShell / macOS / Linux（需 Node.js 18+），免装 npm
            包；接入后对方本机的 Codex / Cursor / Claude / Gemini 会自动注册为可拉入群聊的成员。
          </p>
        </div>

        {/* Step 2: Quick Register / Pair a LAN Device directly */}
        <div className="min-w-0 rounded-2xl border border-border bg-surface-2/50 p-3">
          <div className="mb-2 text-[12px] font-semibold text-fg">
            方式 2：直接登记局域网设备（自动挂载 Codex / Cursor）
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <Field label="设备名称">
              <Input
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                placeholder="例如：Windows-PC"
              />
            </Field>
            <Field label="操作系统">
              <select
                value={osKind}
                onChange={(e) => setOsKind(e.target.value as MeshDeviceOs)}
                className="h-9 w-full rounded-xl border border-border bg-surface px-3 text-[13px] text-fg outline-none focus:border-brand"
              >
                <option value="windows">Windows</option>
                <option value="macos">macOS</option>
                <option value="linux">Linux</option>
              </select>
            </Field>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {EXECUTOR_OPTIONS.map((opt) => {
              const active = executors.includes(opt.id);
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => toggleExecutor(opt.id)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                    active
                      ? "border-brand bg-brand/14 text-brand"
                      : "border-border bg-surface text-muted hover:text-fg",
                  )}
                >
                  {active ? <Check className="h-3 w-3" /> : null}
                  {opt.label}
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex justify-end">
            <Button
              size="sm"
              variant="primary"
              loading={connectDirect.isPending}
              disabled={!mesh?.code}
              onClick={() => connectDirect.mutate()}
            >
              立即接入当前群聊 Mesh
            </Button>
          </div>
        </div>

        {/* Step 3: Team Host Link */}
        <div className="min-w-0 rounded-xl border border-border/80 bg-surface-2/45 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-[12.5px] font-semibold text-fg">
              <Globe className="h-4 w-4 shrink-0 text-brand" />
              <span className="truncate">跨公网团队项目站 ({sessions.length})</span>
            </div>
            <Button
              size="sm"
              variant="secondary"
              className="shrink-0"
              asChild
              onClick={() => onOpenChange(false)}
            >
              <Link to="/team" search={{}}>
                <Users className="h-3.5 w-3.5" />
                进入团队站
                <ExternalLink className="h-3 w-3" />
              </Link>
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
