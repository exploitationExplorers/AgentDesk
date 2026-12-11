import type {
  AgentBaseId,
  MeshDeviceOs,
  MeshExecutorKind,
  MeshPeer,
  MeshSessionInfo,
} from "@agentdesk/shared";
import { Badge, Button, cn } from "@agentdesk/ui";
import { Plus, Radio, Unplug } from "lucide-react";
import { AgentBaseIcon } from "../../components/AgentBaseIcon";

const EXEC_META: Record<MeshExecutorKind, { label: string; baseId: AgentBaseId | null }> = {
  "claude-code": { label: "Claude", baseId: "claude-code" },
  codex: { label: "Codex", baseId: "codex" },
  cursor: { label: "Cursor", baseId: "cursor" },
  gemini: { label: "Gemini", baseId: "gemini-cli" },
  orchestrator: { label: "AgentDesk", baseId: null },
};

export function osLabel(os: MeshDeviceOs): string {
  if (os === "macos") return "macOS";
  if (os === "windows") return "Windows";
  return "Linux";
}

function ExecutorBadges({ executors }: { executors: readonly MeshExecutorKind[] }) {
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {executors.map((ex) => {
        const meta = EXEC_META[ex];
        return (
          <span
            key={ex}
            className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-2/80 px-2 py-0.5 text-[10.5px] font-medium text-fg"
          >
            {meta.baseId ? (
              <AgentBaseIcon id={meta.baseId} size={13} />
            ) : (
              <img src="/agentdesk.svg" alt={meta.label} className="h-3 w-3 object-contain" />
            )}
            {meta.label}
          </span>
        );
      })}
    </div>
  );
}

export function MeshDiscoveryPanel({
  mesh,
  invitingId,
  onInvitePeer,
  onDisconnectPeer,
  onOpenManualJoin,
}: {
  mesh?: MeshSessionInfo;
  invitingId: string | null;
  onInvitePeer: (peer: MeshPeer) => void;
  onDisconnectPeer: (peerId: string) => void;
  onOpenManualJoin: () => void;
}) {
  const peers = mesh?.peers ?? [];

  return (
    <div className="space-y-2.5 border-b border-border/70 p-2.5">
      <div className="flex items-center justify-between px-1">
        <span className="text-[10.5px] font-bold tracking-wider text-subtle uppercase">
          局域网自动发现
        </span>
        <span className="font-mono text-[10px] text-muted">{mesh?.lanIp ?? "127.0.0.1"}</span>
      </div>

      {/* AirDrop-style Radar Card */}
      <div className="rounded-2xl border border-border bg-surface/85 p-3 text-center shadow-xs">
        <div className="cc-radar-rings" aria-hidden="true">
          <span className="cc-radar-ring" />
          <span className="cc-radar-ring" />
          <span className="cc-radar-ring" />
          <span className="cc-radar-core">
            <Radio className="h-3.5 w-3.5" />
          </span>
        </div>
        <div className="text-[12px] font-semibold text-fg">正在扫描同一 Wi-Fi 下的设备</div>
        <div className="mt-0.5 text-[10.5px] text-muted">免部署服务器 · 免写 runner.json</div>
      </div>

      {/* Discovered & Connected LAN Peers */}
      {peers.map((peer) => (
        <div
          key={peer.id}
          className={cn(
            "rounded-2xl border bg-surface/90 p-2.5 transition-all",
            peer.status === "connected" ? "border-success/45" : "border-border",
          )}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="truncate text-[12px] font-semibold text-fg">
              {osLabel(peer.os)} · {peer.name}
            </span>
            <Badge
              tone={peer.status === "connected" ? "success" : "brand"}
              className="shrink-0 px-1.5 py-0 text-[10px]"
            >
              {peer.status === "connected"
                ? `直连 ${peer.latencyMs}ms`
                : `发现 ${peer.latencyMs}ms`}
            </Badge>
          </div>
          <ExecutorBadges executors={peer.executors} />
          <div className="mt-2 flex items-center gap-1.5">
            {peer.status === "connected" ? (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 w-full justify-center text-[11px] text-muted hover:text-danger"
                onClick={() => onDisconnectPeer(peer.id)}
              >
                <Unplug className="h-3 w-3" />
                断开设备
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                loading={invitingId === peer.id}
                className="h-7 w-full justify-center text-[11px]"
                onClick={() => onInvitePeer(peer)}
              >
                <Plus className="h-3 w-3" />
                一键邀请入群
              </Button>
            )}
          </div>
        </div>
      ))}

      {/* Local Machine Summary */}
      {mesh ? (
        <div className="rounded-2xl border border-success/35 bg-surface/85 p-2.5">
          <div className="flex items-center justify-between gap-1.5">
            <span className="truncate text-[12px] font-semibold text-fg">
              {osLabel(mesh.os)} · 本机
            </span>
            <Badge tone="success" className="shrink-0 px-1.5 py-0 text-[10px]">
              在线
            </Badge>
          </div>
          <ExecutorBadges executors={mesh.localExecutors} />
        </div>
      ) : null}

      {peers.length === 0 ? (
        <button
          type="button"
          onClick={onOpenManualJoin}
          className="w-full rounded-xl border border-dashed border-border bg-surface/50 px-2.5 py-2 text-[11px] font-medium text-muted transition-colors hover:border-brand/45 hover:text-brand"
        >
          + 另一台 Windows / Mac 没出现？点此配对
        </button>
      ) : null}
    </div>
  );
}
