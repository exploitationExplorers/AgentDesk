import type { CollaborationRoom, MeshSessionInfo } from "@agentdesk/shared";
import { Badge, Button, LiquidCallButton, cn } from "@agentdesk/ui";
import { Link2, Play, ShieldCheck, Square } from "lucide-react";
import { osLabel } from "./MeshDiscoveryPanel";

export function CollaborationRoomHeader({
  room,
  mesh,
  active,
  centerTab,
  actionPending,
  remainingRounds,
  configured,
  onTabChange,
  onOpenInvite,
  onStop,
  onDiscuss,
}: {
  room: CollaborationRoom;
  mesh?: MeshSessionInfo;
  active: boolean;
  centerTab: "messages" | "knowledge";
  actionPending: boolean;
  remainingRounds: boolean;
  configured: boolean;
  onTabChange: (tab: "messages" | "knowledge") => void;
  onOpenInvite: () => void;
  onStop: () => void;
  onDiscuss: () => void;
}) {
  return (
    <>
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border/75 bg-surface/35 px-4 py-2.5 backdrop-blur-md">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-[14.5px] font-semibold whitespace-nowrap text-fg">
              # {room.name}
            </h2>
            <Badge tone={active ? "brand" : "neutral"} className="shrink-0">
              第 {room.round} / {room.maxRounds} 轮
            </Badge>
            {mesh?.peers
              .filter((p) => p.status === "connected")
              .map((p) => (
                <Badge key={p.id} tone="success" className="hidden xl:inline-flex">
                  {osLabel(p.os)} · {p.name} ({p.latencyMs}ms)
                </Badge>
              ))}
          </div>
        </div>

        <div className="inline-flex shrink-0 rounded-xl border border-border bg-surface-2/70 p-0.5">
          <button
            type="button"
            onClick={() => onTabChange("messages")}
            className={cn(
              "rounded-lg px-3 py-1 text-[12px] font-semibold whitespace-nowrap transition-all",
              centerTab === "messages"
                ? "bg-surface text-fg shadow-xs"
                : "text-muted hover:text-fg",
            )}
          >
            消息
          </button>
          <button
            type="button"
            onClick={() => onTabChange("knowledge")}
            className={cn(
              "rounded-lg px-3 py-1 text-[12px] font-semibold whitespace-nowrap transition-all",
              centerTab === "knowledge"
                ? "bg-surface text-fg shadow-xs"
                : "text-muted hover:text-fg",
            )}
          >
            知识库
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <LiquidCallButton size="sm" onClick={onOpenInvite}>
            <Link2 className="h-3.5 w-3.5" />
            发邀请链接
          </LiquidCallButton>
          {active ? (
            <Button size="sm" variant="danger" disabled={actionPending} onClick={onStop}>
              <Square className="h-3 w-3 fill-current" />
              停止讨论
            </Button>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              disabled={actionPending || !remainingRounds || !configured}
              onClick={onDiscuss}
            >
              <Play className="h-3 w-3 fill-current" />
              {room.round > 0 ? "继续讨论" : "开始讨论"}
            </Button>
          )}
        </div>
      </header>

      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-brand/[0.04] px-4 py-1.5 text-[11px] text-muted">
        <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-brand" />
          跨人信任边界已启用：本机 Agent 仅响应你的本地授权，远端成员与 AI 均在只读沙箱运行，API Key
          各自留在本机。
        </span>
        <span className="shrink-0 font-semibold text-emerald-500">
          {mesh?.publicUrl ? "公网 HTTPS + MCP 在线" : "局域网 + MCP 就绪"}
        </span>
      </div>
    </>
  );
}
