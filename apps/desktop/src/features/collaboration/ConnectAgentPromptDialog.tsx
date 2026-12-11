import type { AgentBaseId, MeshSessionInfo } from "@agentdesk/shared";
import { Button, Dialog, LiquidCallButton, cn } from "@agentdesk/ui";
import { Check, Plug } from "lucide-react";
import { useState } from "react";
import { AgentBaseIcon } from "../../components/AgentBaseIcon";

const PLATFORMS: readonly { id: AgentBaseId | "mcp"; label: string; slug: string }[] = [
  { id: "codex", label: "Codex", slug: "codex" },
  { id: "cursor", label: "Cursor", slug: "cursor" },
  { id: "claude-code", label: "Claude Code", slug: "claude-code" },
  { id: "gemini-cli", label: "Gemini CLI", slug: "gemini-cli" },
  { id: "antigravity", label: "Antigravity", slug: "antigravity" },
  { id: "deepseek-harness", label: "DeepSeek", slug: "deepseek" },
  { id: "kimi-code", label: "Kimi Code", slug: "kimi-code" },
  { id: "mcp", label: "Remote MCP", slug: "mcp" },
];

export function ConnectAgentPromptDialog({
  open,
  mesh,
  roomName,
  onOpenChange,
}: {
  open: boolean;
  mesh?: MeshSessionInfo;
  roomName?: string;
  onOpenChange: (open: boolean) => void;
}) {
  const [selected, setSelected] = useState<(typeof PLATFORMS)[number]>(PLATFORMS[0]!);
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const baseUrl = mesh?.publicUrl ?? `http://${mesh?.lanIp ?? "127.0.0.1"}:${mesh?.port ?? 17895}`;
  const code = mesh?.code ?? "000000";
  const pairingCode = mesh?.pairingCode ?? `${code.slice(0, 3)}-${code.slice(3)}`;
  const mcpUrl = mesh?.mcpUrl ?? `${baseUrl}/mcp`;

  const promptText =
    selected.id === "mcp"
      ? `在任意支持 Streamable HTTP MCP 的客户端添加：\nURL: ${mcpUrl}\n配对口令: ${code}\n连接后即可读写当前群聊消息与群知识库。`
      : `请帮我接入 AgentDesk 跨设备多 Agent 群聊：\n1. 读取接入规范：${baseUrl}/install/${selected.slug}.md?code=${code}\n2. 使用配对码 ${pairingCode} 完成本机绑定并启动后台监听（API Key 仅保留在本机）\n3. 接入后自动加入当前群聊${roomName ? `「${roomName}」` : ""}`;

  function copyPrompt() {
    void navigator.clipboard.writeText(promptText);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="接入我自己的 Agent（复制 1 段话零配置连接）"
      description="不需要填 API Key、不用写 runner.json。选好你的 Agent，把下方提示词直接发给它，它会自动完成配对并保持在线。"
    >
      <div className="grid gap-3.5">
        <div className="grid grid-cols-4 gap-2">
          {PLATFORMS.map((item) => {
            const active = selected.id === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSelected(item)}
                className={cn(
                  "flex flex-col items-center gap-1.5 rounded-2xl border px-2 py-2.5 text-[11.5px] font-semibold transition-all",
                  active
                    ? "border-brand bg-surface text-fg shadow-[0_0_0_2px_color-mix(in_srgb,var(--ad-brand)_22%,transparent)]"
                    : "border-border bg-surface-2/65 text-fg hover:border-brand/45",
                )}
              >
                {item.id === "mcp" ? (
                  <span className="inline-grid h-6 w-6 place-items-center rounded-lg bg-brand/12 text-brand">
                    <Plug className="h-3.5 w-3.5" />
                  </span>
                ) : (
                  <AgentBaseIcon id={item.id} size={22} />
                )}
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between text-[11.5px] font-semibold text-muted">
            <span>
              复制发给 <b className="text-brand">{selected.label}</b>（API Key 永不离本机）
            </span>
            <span className="font-mono text-brand">{pairingCode}</span>
          </div>
          <pre className="overflow-x-auto rounded-2xl border border-border bg-surface-2/75 p-3 font-mono text-[11.5px] leading-5 whitespace-pre-wrap text-fg">
            {promptText}
          </pre>
        </div>

        <div className="flex items-center justify-end gap-2.5">
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            稍后再说
          </Button>
          <LiquidCallButton size="md" onClick={copyPrompt}>
            {copied ? <Check className="h-3.5 w-3.5" /> : null}
            {copied ? "已复制提示词" : "复制提示词发给 AI"}
          </LiquidCallButton>
        </div>
      </div>
    </Dialog>
  );
}
