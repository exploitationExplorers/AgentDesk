import { useTranslation } from "react-i18next";
import { Link } from "@tanstack/react-router";
import type {
  CollaborationRoom,
  CollaborationStatus,
  MeshPeer,
  MeshSessionInfo,
} from "@agentdesk/shared";
import { Badge, Button, Spinner, cn } from "@agentdesk/ui";
import { Globe, MessageSquarePlus, Plug, Plus, Users } from "lucide-react";
import { memo } from "react";
import { isLocalInboxRoom } from "./local-inbox";
import { MeshDiscoveryPanel } from "./MeshDiscoveryPanel";
import { MeshTopologyCanvas } from "./MeshTopologyCanvas";

const STATUS_LABELS: Record<CollaborationStatus, string> = {
  idle: "准备就绪",
  running: "热议中",
  waiting_approval: "待审批",
  awaiting_decision: "等你拍板",
  accepted: "已采纳",
  cancelled: "已停止",
  interrupted: "已中断",
  failed: "未完成",
};

export const CollaborationLeftRail = memo(function CollaborationLeftRail({
  mesh,
  invitingId,
  rooms,
  roomsPending,
  activeRoomId,
  localInbox = false,
  teamSessionCount,
  pulseKey,
  onSelectRoom,
  onCreateRoom,
  onAddMember,
  onConnectPrompt,
  onManageMembers,
  onInvitePeer,
  onDisconnectPeer,
  onOpenManualJoin,
}: {
  mesh?: MeshSessionInfo;
  invitingId: string | null;
  rooms?: CollaborationRoom[];
  roomsPending: boolean;
  activeRoomId?: string;
  localInbox?: boolean;
  teamSessionCount: number;
  pulseKey?: number;
  onSelectRoom: (id: string) => void;
  onCreateRoom: () => void;
  onAddMember: () => void;
  onConnectPrompt: () => void;
  onManageMembers: () => void;
  onInvitePeer: (peer: MeshPeer) => void;
  onDisconnectPeer: (peerId: string) => void;
  onOpenManualJoin: () => void;
}) {
  const { t } = useTranslation("team");
  return (
    <aside className="cc-rail-left">
      <div className="flex items-center justify-between border-b border-border/70 px-3.5 py-3">
        <span className="text-[13px] font-semibold text-fg">多 Agent 群聊</span>
        <Button size="icon" variant="ghost" onClick={onCreateRoom} title="新建群聊">
          <MessageSquarePlus className="h-4 w-4 text-brand" />
        </Button>
      </div>

      {localInbox ? null : (
        <MeshDiscoveryPanel
          mesh={mesh}
          invitingId={invitingId}
          onInvitePeer={onInvitePeer}
          onDisconnectPeer={onDisconnectPeer}
          onOpenManualJoin={onOpenManualJoin}
        />
      )}

      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2.5">
        {roomsPending ? (
          <div className="grid place-items-center py-8">
            <Spinner />
          </div>
        ) : rooms?.length ? (
          rooms.map((item) => {
            const roomIsLocalInbox = isLocalInboxRoom(item);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectRoom(item.id)}
                className={cn("cc-room-item", activeRoomId === item.id && "is-active")}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[13px] font-semibold text-fg"># {item.name}</span>
                  {roomIsLocalInbox ? (
                    <Badge tone="warning" className="shrink-0 px-1.5 py-0 text-[10px]">
                      <span className="inline-flex items-center gap-1">
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-amber-500"
                          aria-hidden="true"
                        />
                        {t("discussion.localInbox.modeBadge")}
                      </span>
                    </Badge>
                  ) : (
                    <Badge
                      tone={
                        item.status === "running"
                          ? "brand"
                          : item.status === "awaiting_decision"
                            ? "warning"
                            : item.status === "accepted"
                              ? "success"
                              : "neutral"
                      }
                      className="shrink-0 px-1.5 py-0 text-[10px]"
                    >
                      {STATUS_LABELS[item.status]}
                    </Badge>
                  )}
                </div>
                <div className="mt-1 truncate text-[11px] text-muted">
                  {item.topic || `${item.participants.length} 个智能体成员`}
                </div>
              </button>
            );
          })
        ) : (
          <div className="rounded-xl border border-dashed border-border p-4 text-center text-[12px] text-muted">
            还没有群聊，点击右上角创建一个多 Agent 讨论群。
          </div>
        )}

        <div className="pt-3">
          <div className="mb-1.5 flex items-center justify-between px-1 text-[10.5px] font-bold tracking-wider text-subtle uppercase">
            <span>跨设备团队群</span>
            <span>{teamSessionCount}</span>
          </div>
          <Link
            to="/team"
            search={{}}
            className="cc-room-item flex items-center justify-between gap-2 no-underline"
          >
            <span className="inline-flex items-center gap-2 text-[12.5px] font-medium text-fg">
              <Globe className="h-3.5 w-3.5 text-brand" />
              跨设备项目群聊
            </span>
            <Badge tone="brand" className="px-1.5 py-0 text-[10px]">
              进入
            </Badge>
          </Link>
        </div>
      </div>

      {localInbox ? null : <MeshTopologyCanvas mesh={mesh} pulseKey={pulseKey} />}

      <div className="flex items-center gap-1.5 border-t border-border/70 p-2.5">
        <Button
          size="sm"
          variant="secondary"
          className="flex-1 justify-center"
          onClick={onAddMember}
        >
          <Plus className="h-3.5 w-3.5" />
          添加 Agent
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={onConnectPrompt}
          title="复制提示词零配置接入本地 Agent / MCP"
        >
          <Plug className="h-3.5 w-3.5 text-brand" />
        </Button>
        <Button size="sm" variant="ghost" onClick={onManageMembers} title="管理全部成员">
          <Users className="h-3.5 w-3.5" />
        </Button>
      </div>
    </aside>
  );
});
