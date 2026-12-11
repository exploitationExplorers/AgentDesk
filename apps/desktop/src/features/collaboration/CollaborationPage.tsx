import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import type {
  CollaborationMember,
  CollaborationMessage,
  CollaborationRoomDetail,
} from "@agentdesk/shared";
import { Badge, Button, EmptyState } from "@agentdesk/ui";
import { Check, Globe, MessageSquarePlus, Play, RefreshCw, Square, UserPlus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readTeamSessions } from "../team/team-api";
import { collaborationApi } from "./collaboration-api";
import { CollaborationAvatar } from "./CollaborationAvatar";
import {
  AddCollaborationMember,
  CollaborationMembers,
  CreateCollaborationRoom,
  collaborationError,
} from "./CollaborationDialogs";
import { CollaborationComposer } from "./CollaborationComposer";
import { CollaborationLeftRail } from "./CollaborationLeftRail";
import { CollaborationApproval, CollaborationMessageRow } from "./CollaborationMessages";
import { CollaborationRightRail } from "./CollaborationRightRail";
import { CrossDeviceInviteDialog } from "./CrossDeviceInviteDialog";
import { meshApi } from "./mesh-api";
import { osLabel } from "./MeshDiscoveryPanel";
import "./collaboration.css";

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
    refetchIntervalInBackground: false,
  });
  const rooms = useQuery({
    queryKey: ["collaboration", "rooms"],
    queryFn: collaborationApi.rooms,
    refetchInterval: 6_000,
    refetchIntervalInBackground: false,
  });
  const mesh = useQuery({
    queryKey: ["mesh", "status"],
    queryFn: meshApi.status,
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const refreshCode = useMutation({
    mutationFn: meshApi.refreshCode,
    onSuccess: (next) => client.setQueryData(["mesh", "status"], next),
  });
  const invitePeer = useMutation({
    mutationFn: (peerId: string) => meshApi.invitePeer(peerId),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["mesh", "status"] }),
  });
  const disconnectPeer = useMutation({
    mutationFn: (peerId: string) => meshApi.disconnectPeer(peerId),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["mesh", "status"] }),
  });

  // Auto-select the first room when landing on /collaboration without a ?room= param.
  const activeRoomId = roomId ?? rooms.data?.[0]?.id;

  const detail = useQuery({
    queryKey: ["collaboration", "room", activeRoomId],
    queryFn: ({ signal }) => collaborationApi.detail(activeRoomId!, signal),
    enabled: Boolean(activeRoomId),
    refetchInterval: (query) =>
      ["running", "waiting_approval"].includes(query.state.data?.room.status ?? "") ? 700 : 5_000,
    refetchIntervalInBackground: false,
  });

  const room = detail.data?.room;
  const roomMembers = useMemo(() => detail.data?.members ?? [], [detail.data?.members]);
  const allMembers = members.data ?? [];
  const messages = useMemo(() => detail.data?.messages ?? [], [detail.data?.messages]);
  const pendingApprovals = detail.data?.pendingApprovals ?? [];
  const messageById = useMemo(() => new Map(messages.map((item) => [item.id, item])), [messages]);
  const memberNameById = useMemo(
    () => new Map(roomMembers.map((item) => [item.id, item.name])),
    [roomMembers],
  );
  const handleReply = useCallback((target: CollaborationMessage) => {
    setReplyTo(target);
    inputRef.current?.focus();
  }, []);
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

  const prevRoomRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const roomChanged = prevRoomRef.current !== activeRoomId;
    prevRoomRef.current = activeRoomId;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (roomChanged || distanceFromBottom < 140) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeRoomId, messages.length, pendingApprovals.length, room?.status]);

  const selectRoom = useCallback(
    (id: string) => {
      void navigate({ to: "/collaboration", search: { room: id } });
    },
    [navigate],
  );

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
      <CollaborationLeftRail
        mesh={mesh.data}
        invitingId={invitePeer.isPending ? (invitePeer.variables ?? null) : null}
        rooms={rooms.data}
        roomsPending={rooms.isPending}
        activeRoomId={activeRoomId}
        teamSessionCount={teamSessions.length}
        onSelectRoom={selectRoom}
        onCreateRoom={() => setModal("create")}
        onAddMember={() => setModal("add")}
        onManageMembers={() => setModal("members")}
        onInvitePeer={(peer) => invitePeer.mutate(peer.id)}
        onDisconnectPeer={(peerId) => disconnectPeer.mutate(peerId)}
        onOpenManualJoin={() => setCrossDeviceOpen(true)}
      />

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
                  {mesh.data?.peers
                    .filter((p) => p.status === "connected")
                    .map((p) => (
                      <Badge key={p.id} tone="success" className="hidden xl:inline-flex">
                        {osLabel(p.os)} · {p.name} ({p.latencyMs}ms)
                      </Badge>
                    ))}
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
                    reply={msg.replyToId ? messageById.get(msg.replyToId) : undefined}
                    memberNames={memberNameById}
                    onReply={handleReply}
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
            <CollaborationComposer
              inputRef={inputRef}
              draft={draft}
              replyTo={replyTo}
              roomMembers={roomMembers}
              pending={action.isPending}
              onDraftChange={setDraft}
              onClearReply={() => setReplyTo(null)}
              onMentionClick={handleMentionClick}
              onSubmit={handleSubmit}
            />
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
        mesh={mesh.data}
        refreshingCode={refreshCode.isPending}
        onRefreshCode={() => refreshCode.mutate()}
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
      <CrossDeviceInviteDialog
        open={crossDeviceOpen}
        mesh={mesh.data}
        onOpenChange={setCrossDeviceOpen}
      />
    </div>
  );
}
