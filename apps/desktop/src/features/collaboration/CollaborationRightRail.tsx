import type {
  CollaborationMember,
  CollaborationMessage,
  CollaborationRoom,
  MeshSessionInfo,
} from "@agentdesk/shared";
import { Badge, Button, cn } from "@agentdesk/ui";
import { Check, Copy, Link2, RefreshCw, Sparkles, UserPlus } from "lucide-react";
import { useState } from "react";
import { CollaborationAvatar } from "./CollaborationAvatar";
import { collaborationRoleLabels } from "./CollaborationDialogs";
import {
  CollaborationGovernancePanel,
  type CollaborationModeId,
} from "./CollaborationGovernancePanel";
import { LocalInboxRightPanel } from "./LocalInboxRightPanel";
import { osLabel } from "./MeshDiscoveryPanel";

function stripMarkdown(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`~|-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function CollaborationRightRail({
  roomId,
  localInbox = false,
  members,
  participants,
  activeMemberId,
  messages,
  mesh,
  refreshingCode,
  onRefreshCode,
  onModeChange,
  onMentionMember,
  onOpenCrossDevice,
  onManageMembers,
}: {
  roomId?: string;
  localInbox?: boolean;
  members: CollaborationMember[];
  participants: CollaborationRoom["participants"];
  activeMemberId?: string | null;
  messages: CollaborationMessage[];
  mesh?: MeshSessionInfo;
  refreshingCode: boolean;
  onRefreshCode: () => void;
  onModeChange?: (mode: CollaborationModeId) => void;
  onMentionMember: (member: CollaborationMember) => void;
  onOpenCrossDevice: () => void;
  onManageMembers: () => void;
}) {
  const [copiedKind, setCopiedKind] = useState<"cmd" | "url" | null>(null);
  const roleByMember = Object.fromEntries(participants.map((p) => [p.memberId, p.role]));
  const connectedPeers = (mesh?.peers ?? []).filter((p) => p.status === "connected");
  const highlights = messages
    .filter((m) => m.author.kind === "agent" && m.content.trim().length > 0)
    .slice(-4)
    .reverse();

  const formattedCode = mesh?.code ? `${mesh.code.slice(0, 3)} · ${mesh.code.slice(3)}` : "··· ···";

  function copyText(kind: "cmd" | "url", value: string) {
    if (!value) return;
    void navigator.clipboard.writeText(value);
    setCopiedKind(kind);
    window.setTimeout(() => setCopiedKind(null), 1600);
  }

  return (
    <aside className="cc-rail-right">
      {localInbox ? (
        <LocalInboxRightPanel members={members} onMentionMember={onMentionMember} />
      ) : (
        <>
          {roomId ? (
            <CollaborationGovernancePanel roomId={roomId} onModeChange={onModeChange} />
          ) : null}

          {/* Bloome / Orca Style 10-Second 6-Digit Join Code Card */}
          <div className="rounded-2xl border border-brand/28 bg-gradient-to-br from-brand/10 via-surface/90 to-surface/90 p-3 text-center shadow-xs">
            <div className="flex items-center justify-between text-[11px] font-semibold text-muted">
              <span>跨设备 10 秒加入口令</span>
              <button
                type="button"
                onClick={onRefreshCode}
                disabled={refreshingCode}
                title="刷新 6 位口令"
                className="rounded-md p-1 text-subtle transition-colors hover:bg-surface-2 hover:text-fg"
              >
                <RefreshCw className={cn("h-3 w-3", refreshingCode && "animate-spin")} />
              </button>
            </div>
            <div className="my-1 font-mono text-[24px] font-extrabold tracking-[0.16em] text-brand">
              {formattedCode}
            </div>
            <div className="truncate font-mono text-[10.5px] text-subtle">
              {mesh?.joinCommand ?? "正在生成局域网加入命令…"}
            </div>
            <div className="mt-2.5 flex items-center justify-center gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                className="h-7 flex-1 justify-center text-[11px]"
                onClick={() => copyText("cmd", mesh?.joinCommand ?? "")}
              >
                {copiedKind === "cmd" ? (
                  <Check className="h-3 w-3 text-success" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                {copiedKind === "cmd" ? "已复制" : "复制命令"}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="h-7 flex-1 justify-center text-[11px]"
                onClick={() => copyText("url", mesh?.joinUrl ?? "")}
              >
                {copiedKind === "url" ? (
                  <Check className="h-3 w-3 text-success" />
                ) : (
                  <Link2 className="h-3 w-3" />
                )}
                {copiedKind === "url" ? "已复制" : "分享链接"}
              </Button>
            </div>
          </div>

          {/* Squad Presence (Local + Connected Cross-Device Peers) */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-bold tracking-wider text-subtle uppercase">
                群内智能体 ({members.length + connectedPeers.length})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenCrossDevice}
                  className="inline-flex items-center gap-0.5 text-[11px] font-medium text-brand hover:underline"
                >
                  <UserPlus className="h-3 w-3" />
                  拉人
                </button>
                <button
                  type="button"
                  onClick={onManageMembers}
                  className="text-[11px] font-medium text-muted hover:text-fg"
                >
                  管理
                </button>
              </div>
            </div>
            <div className="grid gap-2">
              {members.map((member) => {
                const speaking = member.id === activeMemberId;
                const role = roleByMember[member.id];
                return (
                  <button
                    key={member.id}
                    type="button"
                    onClick={() => onMentionMember(member)}
                    title={`点击 @${member.name}`}
                    className={cn("cc-member-pill w-full text-left", speaking && "is-speaking")}
                  >
                    <CollaborationAvatar agent={member.agent} name={member.name} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[12.5px] font-semibold text-fg">
                          {member.name}
                        </span>
                        <Badge tone="neutral" className="shrink-0 px-1 py-0 text-[9.5px]">
                          本机
                        </Badge>
                      </div>
                      <div className="truncate text-[11px] text-muted">
                        {speaking
                          ? "正在发言…"
                          : role
                            ? collaborationRoleLabels[role]
                            : member.modelSelection.model}
                      </div>
                    </div>
                    <span
                      className={cn(
                        "h-2 w-2 shrink-0 rounded-full",
                        speaking
                          ? "bg-brand shadow-[0_0_8px_var(--ad-brand)]"
                          : member.available
                            ? "bg-success"
                            : "bg-warning",
                      )}
                    />
                  </button>
                );
              })}

              {connectedPeers.map((peer) => (
                <div key={peer.id} className="cc-member-pill border-success/40">
                  <CollaborationAvatar agent="code" name={peer.executors[0] ?? peer.name} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[12.5px] font-semibold text-fg">
                        {peer.name}
                      </span>
                      <Badge tone="brand" className="shrink-0 px-1 py-0 text-[9.5px]">
                        {osLabel(peer.os)}
                      </Badge>
                    </div>
                    <div className="truncate font-mono text-[10.5px] text-muted">
                      {peer.executors.join(" + ")} · {peer.latencyMs}ms
                    </div>
                  </div>
                  <span className="h-2 w-2 shrink-0 rounded-full bg-success" />
                </div>
              ))}

              {members.length === 0 && connectedPeers.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border p-3 text-center text-[11.5px] text-muted">
                  当前群聊还没有配置智能体成员
                </div>
              ) : null}
            </div>
          </div>
        </>
      )}

      {/* Live Consensus & Evidence Board */}
      <div className="min-h-0 flex-1">
        <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-subtle uppercase">
          <Sparkles className="h-3.5 w-3.5 text-brand" />
          实时讨论要点
        </div>
        <div className="grid gap-2">
          {highlights.length > 0 ? (
            highlights.map((msg) => (
              <div
                key={msg.id}
                className="rounded-xl border border-border bg-surface/75 p-2.5 text-[11.5px] leading-5 text-muted"
              >
                <div className="mb-0.5 font-semibold text-fg">{msg.author.name}</div>
                <p className="line-clamp-3">{stripMarkdown(msg.content)}</p>
              </div>
            ))
          ) : (
            <div className="rounded-xl border border-border/70 bg-surface/50 p-3 text-[11.5px] leading-5 text-muted">
              发送主题后，各智能体的核心观点、分歧与核验结论会自动汇总于此。
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
