import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { MeshDeviceOs, MeshExecutorKind, MeshSessionInfo } from "@agentdesk/shared";
import { Badge, Button, Dialog, Field, Input, cn } from "@agentdesk/ui";
import { Check, Copy, ExternalLink, Globe, Laptop, Users } from "lucide-react";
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
  const [copied, setCopied] = useState(false);
  const [deviceName, setDeviceName] = useState("Windows-Workstation");
  const [osKind, setOsKind] = useState<MeshDeviceOs>("windows");
  const [executors, setExecutors] = useState<MeshExecutorKind[]>(["codex", "cursor"]);
  const sessions = readTeamSessions();

  const pairCmd =
    mesh?.joinCommand ??
    `npx chuxin-agentdesk join ${mesh?.code ?? "000000"} --host http://127.0.0.1:17890`;

  const connectDirect = useMutation({
    mutationFn: () =>
      meshApi.join({
        code: mesh?.code ?? "",
        deviceName: deviceName.trim() || "Windows-PC",
        os: osKind,
        lanIp: mesh?.lanIp ?? "127.0.0.1",
        port: mesh?.port ?? 17890,
        executors,
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["mesh", "status"] });
      onOpenChange(false);
    },
  });

  function toggleExecutor(id: MeshExecutorKind) {
    setExecutors((prev) => {
      if (prev.includes(id)) return prev.length > 1 ? prev.filter((x) => x !== id) : prev;
      return [...prev, id];
    });
  }

  function copyCommand() {
    void navigator.clipboard.writeText(pairCmd);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="跨设备 10 秒拉入 Agent"
      description="免部署服务器、免手写 runner.json：用 6 位口令把旁边 Windows / Mac 或远程同事本机的 Codex / Cursor / Claude 拉进群聊，API Key 始终留在各自电脑。"
    >
      <div className="grid min-w-0 gap-4">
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
