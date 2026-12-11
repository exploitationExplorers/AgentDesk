import type {
  CollaborationMember,
  CollaborationMessage,
  CollaborationRoom,
} from "@agentdesk/shared";
import { Badge, Button, cn } from "@agentdesk/ui";
import { Globe, Sparkles, UserPlus } from "lucide-react";
import { readTeamSessions } from "../team/team-api";
import { CollaborationAvatar } from "./CollaborationAvatar";
import { collaborationRoleLabels } from "./CollaborationDialogs";

function stripMarkdown(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`~|-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function CollaborationRightRail({
  members,
  participants,
  activeMemberId,
  messages,
  onMentionMember,
  onOpenCrossDevice,
  onManageMembers,
}: {
  members: CollaborationMember[];
  participants: CollaborationRoom["participants"];
  activeMemberId?: string | null;
  messages: CollaborationMessage[];
  onMentionMember: (member: CollaborationMember) => void;
  onOpenCrossDevice: () => void;
  onManageMembers: () => void;
}) {
  const teamSessions = readTeamSessions();
  const roleByMember = Object.fromEntries(participants.map((p) => [p.memberId, p.role]));
  const highlights = messages
    .filter((m) => m.author.kind === "agent" && m.content.trim().length > 0)
    .slice(-4)
    .reverse();

  return (
    <aside className="cc-rail-right">
      {/* Local Squad Presence */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-bold tracking-wider text-subtle uppercase">
            群内智能体 ({members.length})
          </span>
          <button
            type="button"
            onClick={onManageMembers}
            className="text-[11px] font-medium text-brand hover:underline"
          >
            管理
          </button>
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
                  <div className="truncate text-[12.5px] font-semibold text-fg">{member.name}</div>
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
          {members.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-3 text-center text-[11.5px] text-muted">
              当前群聊还没有配置智能体成员
            </div>
          ) : null}
        </div>
      </div>

      {/* Cross-Device Teammate Agents Card */}
      <div className="rounded-2xl border border-border bg-surface/75 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-fg">
            <Globe className="h-3.5 w-3.5 text-brand" />
            跨设备成员 Agent
          </span>
          <Badge tone={teamSessions.length > 0 ? "success" : "neutral"}>
            {teamSessions.length > 0 ? `${teamSessions.length} 个团队群` : "支持接入"}
          </Badge>
        </div>
        <p className="mt-1.5 text-[11.5px] leading-4.5 text-muted">
          把产品、后端或测试同事本机的 Claude Code / Codex / Cursor 拉入同一群聊协作。
        </p>
        <Button
          size="sm"
          variant="secondary"
          className="mt-2.5 w-full justify-center"
          onClick={onOpenCrossDevice}
        >
          <UserPlus className="h-3.5 w-3.5 text-brand" />
          拉入产品 / 后端 Agent
        </Button>
      </div>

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
