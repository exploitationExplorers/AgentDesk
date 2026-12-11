import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import type {
  CollaborationMember,
  CollaborationMessage,
  CollaborationRoomDetail,
  CollaborationStatus,
} from "@agentdesk/shared";
import { Badge, Button, EmptyState, Spinner, cn } from "@agentdesk/ui";
import {
  ArrowUp,
  Check,
  Globe,
  MessageSquarePlus,
  Play,
  Plus,
  RefreshCw,
  Square,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { readTeamSessions } from "../team/team-api";
import { collaborationApi } from "./collaboration-api";
import { CollaborationAvatar } from "./CollaborationAvatar";
import {
  AddCollaborationMember,
  CollaborationMembers,
  CreateCollaborationRoom,
  collaborationError,
} from "./CollaborationDialogs";
import { CollaborationApproval, CollaborationMessageRow } from "./CollaborationMessages";
import { CollaborationRightRail } from "./CollaborationRightRail";
import { CrossDeviceInviteDialog } from "./CrossDeviceInviteDialog";
import "./collaboration.css";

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

type RoomAction = {
  kind: "discuss" | "message" | "stop" | "agree" | "continue";
  roomId: string;
  requestId: string;
  content?: string;
  mentionIds?: string[];
  replyToId?: string;
};

export function CollaborationPage() {
  const { room: roomId } = useSearch({ strict: false }) as { room?: string };
  const navigate = useNavigate();
  const client = useQueryClient();
  const [modal, setModal] = useState<"add" | "create" | "members" | null>(null);
  const [crossDeviceOpen, setCrossDeviceOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [mentions, setMentions] = useState<string[]>([]);
  const [replyTo, setReplyTo] = useState<CollaborationMessage | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const sources = useQuery({
    queryKey: ["collaboration", "sources"],
    queryFn: collaborationApi.sources,
    staleTime: 15_000,
  });
  const members = useQuery({
    queryKey: ["collaboration", "members"],
    queryFn: collaborationApi.members,
    refetchInterval: 10_000,
  });
  const rooms = useQuery({
    queryKey: ["collaboration", "rooms"],
    queryFn: collaborationApi.rooms,
    refetchInterval: 5_000,
  });

  // Auto-select the first room when landing on /collaboration without a ?room= param.
  const activeRoomId = roomId ?? rooms.data?.[0]?.id;

  const detail = useQuery({
    queryKey: ["collaboration", "room", activeRoomId],
    queryFn: ({ signal }) => collaborationApi.detail(activeRoomId!, signal),
    enabled: Boolean(activeRoomId),
    refetchInterval: (query) =>
      ["running", "waiting_approval"].includes(query.state.data?.room.status ?? "") ? 700 : 3_000,
  });

  const room = detail.data?.room;
  const roomMembers = detail.data?.members ?? [];
  const allMembers = members.data ?? [];
  const messages = detail.data?.messages ?? [];
  const pendingApprovals = detail.data?.pendingApprovals ?? [];
  const active = room?.status === "running" || room?.status === "waiting_approval";
  const activeMember = roomMembers.find((m) => m.id === room?.activeMemberId);
  const configured = roomMembers.every((m) => m.available);
  const sameRoundRetry = room
    ? ["failed", "cancelled", "interrupted"].includes(room.status)
    : false;
  const remainingRounds = room ? room.round < room.maxRounds || sameRoundRetry : false;
  const teamSessions = readTeamSessions();

  const action = useMutation({
    mutationFn: (input: RoomAction) => {
      const { roomId: id, requestId, content, mentionIds, replyToId } = input;
      if (input.kind === "stop") return collaborationApi.stop(id);
      if (input.kind === "agree" || input.kind === "continue") {
        return collaborationApi.decide(id, {
          requestId,
          action: input.kind,
          ...(content ? { content } : {}),
        });
      }
      return collaborationApi[input.kind](id, {
        requestId,
        ...(content ? { content } : {}),
        ...(mentionIds?.length ? { mentionIds } : {}),
        ...(replyToId ? { replyToId } : {}),
      });
    },
    onSuccess: (data, input) => {
      client.setQueryData<CollaborationRoomDetail>(["collaboration", "room", data.room.id], data);
      void client.invalidateQueries({ queryKey: ["collaboration", "rooms"] });
      if (input.kind === "message" || input.kind === "discuss") {
        setDraft("");
        setMentions([]);
        setReplyTo(null);
      }
    },
  });

  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [messages.length, pendingApprovals.length, room?.status]);

  function selectRoom(id: string) {
    void navigate({ to: "/collaboration", search: { room: id } });
  }

  function perform(kind: RoomAction["kind"], content?: string) {
    if (!activeRoomId || action.isPending) return;
    const mentioned = [
      ...new Set([
        ...mentions,
        ...roomMembers.filter((m) => content?.includes(`@${m.name}`)).map((m) => m.id),
      ]),
    ];
    action.mutate({
      kind,
      roomId: activeRoomId,
      requestId: crypto.randomUUID(),
      ...(content?.trim() ? { content: content.trim() } : {}),
      mentionIds: mentioned,
      replyToId: replyTo?.id,
    });
  }

  function handleMentionClick(member: CollaborationMember) {
    setMentions((prev) => (prev.includes(member.id) ? prev : [...prev, member.id]));
    setDraft((prev) => (prev.includes(`@${member.name}`) ? prev : `${prev}@${member.name} `));
    inputRef.current?.focus();
  }

  function handleSubmit() {
    if (!draft.trim() || !activeRoomId || action.isPending) return;
    perform(active ? "message" : "discuss", draft);
  }

  return (
    <div className="cc-studio">
      {/* Column 1: Multi-Agent Rooms & Cross-Device Team Switcher */}
      <aside className="cc-rail-left">
        <div className="flex items-center justify-between border-b border-border/70 px-3.5 py-3">
          <span className="text-[13px] font-semibold text-fg">多 Agent 群聊</span>
          <Button size="icon" variant="ghost" onClick={() => setModal("create")} title="新建群聊">
            <MessageSquarePlus className="h-4 w-4 text-brand" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2.5">
          {rooms.isPending ? (
            <div className="grid place-items-center py-8">
              <Spinner />
            </div>
          ) : rooms.data?.length ? (
            rooms.data.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => selectRoom(item.id)}
                className={cn("cc-room-item", activeRoomId === item.id && "is-active")}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[13px] font-semibold text-fg"># {item.name}</span>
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
                </div>
                <div className="mt-1 truncate text-[11px] text-muted">
                  {item.topic || `${item.participants.length} 个智能体成员`}
                </div>
              </button>
            ))
          ) : (
            <div className="rounded-xl border border-dashed border-border p-4 text-center text-[12px] text-muted">
              还没有群聊，点击右上角创建一个多 Agent 讨论群。
            </div>
          )}

          {/* Cross-Device Team Rooms Section */}
          <div className="pt-3">
            <div className="mb-1.5 flex items-center justify-between px-1 text-[10.5px] font-bold tracking-wider text-subtle uppercase">
              <span>跨设备团队群</span>
              <span>{teamSessions.length}</span>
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

        <div className="flex items-center gap-1.5 border-t border-border/70 p-2.5">
          <Button
            size="sm"
            variant="secondary"
            className="flex-1 justify-center"
            onClick={() => setModal("add")}
          >
            <Plus className="h-3.5 w-3.5" />
            添加 Agent
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setModal("members")}
            title="管理全部成员"
          >
            <Users className="h-3.5 w-3.5" />
          </Button>
        </div>
      </aside>

      {/* Column 2: Central Bloome-Style Live Discussion Stream */}
      <section className="cc-chat-center">
        {room ? (
          <>
            <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/75 bg-surface/35 px-5 py-3 backdrop-blur-md">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="truncate text-[14.5px] font-semibold text-fg"># {room.name}</h2>
                  <Badge tone={active ? "brand" : "neutral"}>
                    第 {room.round} / {room.maxRounds} 轮
                  </Badge>
                </div>
                {room.topic ? (
                  <p className="mt-0.5 truncate text-[11.5px] text-muted">{room.topic}</p>
                ) : null}
              </div>

              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={() => setCrossDeviceOpen(true)}>
                  <UserPlus className="h-3.5 w-3.5 text-brand" />
                  拉入跨设备 Agent
                </Button>
                {active ? (
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={action.isPending}
                    onClick={() => perform("stop")}
                  >
                    <Square className="h-3 w-3 fill-current" />
                    停止讨论
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={action.isPending || !remainingRounds || !configured}
                    onClick={() => perform("discuss")}
                  >
                    <Play className="h-3 w-3 fill-current" />
                    {room.round > 0 ? "继续讨论" : "开始多 Agent 讨论"}
                  </Button>
                )}
              </div>
            </header>

            <div ref={bodyRef} className="cc-messages-scroll">
              {messages.length === 0 ? (
                <EmptyState
                  title="多 Agent 群聊已就绪"
                  description="在下方输入需求或 @ 指定智能体，也可以点击右上角「拉入跨设备 Agent」邀请产品或后端同事的 Agent 一起讨论。"
                />
              ) : (
                messages.map((msg) => (
                  <CollaborationMessageRow
                    key={msg.id}
                    message={msg}
                    messages={messages}
                    members={roomMembers}
                    onReply={(target) => {
                      setReplyTo(target);
                      inputRef.current?.focus();
                    }}
                  />
                ))
              )}

              {pendingApprovals.map((approval) => (
                <CollaborationApproval key={approval.id} approval={approval} roomId={room.id} />
              ))}

              {room.status === "awaiting_decision" ? (
                <div className="cc-decision-card flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[13.5px] font-semibold text-fg">
                      ✨ 本轮多 Agent 讨论已完成，等待你拍板
                    </div>
                    <div className="mt-0.5 text-[12px] text-muted">
                      采纳当前共识结论，或要求群内智能体继续深入辩论与核验。
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={action.isPending}
                      onClick={() => perform("continue")}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      继续讨论
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={action.isPending}
                      onClick={() => perform("agree")}
                    >
                      <Check className="h-3.5 w-3.5" />
                      采纳结论
                    </Button>
                  </div>
                </div>
              ) : null}

              {action.error ? (
                <div className="cc-error px-1" role="alert">
                  {collaborationError(action.error)}
                </div>
              ) : null}
            </div>

            {/* Live Typing Indicator */}
            {activeMember ? (
              <div className="flex items-center gap-2 px-5 pb-1.5 text-[12px] text-muted">
                <CollaborationAvatar
                  agent={activeMember.agent}
                  name={activeMember.name}
                  className="h-5 w-5 rounded-md p-0.5"
                />
                <span>
                  <b className="text-fg">{activeMember.name}</b> 正在结合上下文思考回复
                </span>
                <span className="cc-typing-dots">
                  <span />
                  <span />
                  <span />
                </span>
              </div>
            ) : null}

            {/* Bloome-style @Mention Bar & Glass Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSubmit();
              }}
              className="shrink-0 border-t border-border/75 bg-surface/35 px-5 py-3 backdrop-blur-md"
            >
              {replyTo ? (
                <div className="mb-2 flex items-center justify-between rounded-xl border border-border bg-surface-2/75 px-3 py-1.5 text-[11.5px] text-muted">
                  <span className="truncate">
                    回复 <b className="text-fg">{replyTo.author.name}</b>：{replyTo.content}
                  </span>
                  <button
                    type="button"
                    aria-label="取消引用"
                    onClick={() => setReplyTo(null)}
                    className="ml-2 text-subtle hover:text-fg"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : null}

              {roomMembers.length > 0 ? (
                <div className="mb-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-subtle">快捷 @ 点名：</span>
                  {roomMembers.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleMentionClick(m)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface/85 py-0.5 pr-2.5 pl-1 text-[11.5px] font-medium text-fg transition-colors hover:border-brand hover:text-brand"
                    >
                      <CollaborationAvatar
                        agent={m.agent}
                        name={m.name}
                        className="h-4 w-4 rounded-sm p-0.5"
                      />
                      <span>@{m.name}</span>
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="lb-glass flex items-center gap-2 rounded-2xl p-1.5 pl-3.5 focus-within:ring-2 focus-within:ring-brand/30">
                <input
                  ref={inputRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="输入议题、随时插话，或点击上方 @ 点名指定 Agent 发言…"
                  className="h-8 min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-subtle"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  disabled={!draft.trim() || action.isPending}
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                  发送
                </Button>
              </div>
            </form>
          </>
        ) : (
          <div className="grid h-full place-items-center p-8">
            <EmptyState
              title="创建一个多 Agent 团队群聊"
              description="把本机的 Gemini、Claude Code、Cursor、Codex 以及跨设备产品/后端同事的 Agent 拉进同一个群里实时讨论。"
              action={
                <div className="flex items-center gap-2">
                  <Button variant="primary" onClick={() => setModal("create")}>
                    <MessageSquarePlus className="h-4 w-4" />
                    新建群聊
                  </Button>
                  <Button variant="secondary" onClick={() => setCrossDeviceOpen(true)}>
                    <Globe className="h-4 w-4" />
                    接入跨设备 Agent
                  </Button>
                </div>
              }
            />
          </div>
        )}
      </section>

      {/* Column 3: Squad Presence, Cross-Device Agents & Consensus */}
      <CollaborationRightRail
        members={roomMembers}
        participants={room?.participants ?? []}
        activeMemberId={room?.activeMemberId}
        messages={messages}
        onMentionMember={handleMentionClick}
        onOpenCrossDevice={() => setCrossDeviceOpen(true)}
        onManageMembers={() => setModal("members")}
      />

      {/* Modals */}
      {modal === "add" && sources.data ? (
        <AddCollaborationMember
          sources={sources.data}
          onClose={() => setModal(null)}
          onAdded={() => {
            setModal(null);
            void client.invalidateQueries({ queryKey: ["collaboration", "members"] });
          }}
        />
      ) : null}
      {modal === "create" ? (
        <CreateCollaborationRoom
          members={allMembers}
          onClose={() => setModal(null)}
          onCreated={(created) => {
            setModal(null);
            selectRoom(created.id);
          }}
        />
      ) : null}
      {modal === "members" ? (
        <CollaborationMembers
          members={allMembers}
          roles={new Map((room?.participants ?? []).map((p) => [p.memberId, p.role]))}
          onClose={() => setModal(null)}
        />
      ) : null}
      <CrossDeviceInviteDialog open={crossDeviceOpen} onOpenChange={setCrossDeviceOpen} />
    </div>
  );
}
