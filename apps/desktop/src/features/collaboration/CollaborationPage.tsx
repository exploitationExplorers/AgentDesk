import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type {
  CollaborationMember,
  CollaborationMessage,
  CollaborationRoomDetail,
} from "@agentdesk/shared";
import { Button, EmptyState } from "@agentdesk/ui";
import { Globe, MessageSquarePlus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readTeamSessions } from "../team/team-api";
import { collaborationApi, performRoomAction, type RoomAction } from "./collaboration-api";
import { CollaborationDecision } from "./CollaborationDecision";
import { CollaborationAvatar } from "./CollaborationAvatar";
import {
  AddCollaborationMember,
  CollaborationMembers,
  CreateCollaborationRoom,
  collaborationError,
} from "./CollaborationDialogs";
import { CollaborationComposer } from "./CollaborationComposer";
import { CollaborationKnowledgeTab } from "./CollaborationKnowledgeTab";
import { CollaborationLeftRail } from "./CollaborationLeftRail";
import { CollaborationApproval, CollaborationMessageRow } from "./CollaborationMessages";
import { CollaborationRightRail } from "./CollaborationRightRail";
import { CollaborationRoomHeader } from "./CollaborationRoomHeader";
import { ConnectAgentPromptDialog } from "./ConnectAgentPromptDialog";
import { CrossDeviceInviteDialog } from "./CrossDeviceInviteDialog";
import { mentionedInboxSeats, inboxMemberId } from "@agentdesk/shared";
import { isLocalInboxRoom } from "./local-inbox";
import { meshApi } from "./mesh-api";
import "./collaboration.css";

export function CollaborationPage() {
  const { t } = useTranslation("team");
  const { room: roomId } = useSearch({ strict: false }) as { room?: string };
  const navigate = useNavigate();
  const client = useQueryClient();
  const [modal, setModal] = useState<"add" | "create" | "members" | null>(null);
  const [crossDeviceOpen, setCrossDeviceOpen] = useState(false);
  const [connectPromptOpen, setConnectPromptOpen] = useState(false);
  const [centerTab, setCenterTab] = useState<"messages" | "knowledge">("messages");
  const [pulseKey, setPulseKey] = useState(0);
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
  const localInbox = isLocalInboxRoom(room, roomMembers);
  const activeMember = roomMembers.find((m) => m.id === room?.activeMemberId);
  const configured = roomMembers.every((m) => m.available);
  const sameRoundRetry = room
    ? ["failed", "cancelled", "interrupted"].includes(room.status)
    : false;
  const remainingRounds = room ? room.round < room.maxRounds || sameRoundRetry : false;
  const teamSessions = readTeamSessions();

  const action = useMutation({
    mutationFn: performRoomAction,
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
    const mentioned = localInbox
      ? mentionedInboxSeats(content ?? "").map(inboxMemberId)
      : [
          ...new Set([
            ...mentions,
            ...roomMembers
              .filter((member) => content?.includes(`@${member.name}`))
              .map((member) => member.id),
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
    if (!localInbox)
      setMentions((prev) => (prev.includes(member.id) ? prev : [...prev, member.id]));
    setDraft((prev) =>
      prev.includes(`@${member.name}`)
        ? prev
        : `${prev}${prev && !prev.endsWith(" ") ? " " : ""}@${member.name} `,
    );
    inputRef.current?.focus();
  }

  function handleSubmit(messageOnly: boolean) {
    if (!draft.trim() || !activeRoomId || action.isPending) return;
    setPulseKey((k) => k + 1);
    perform(localInbox || active || messageOnly || !remainingRounds ? "message" : "discuss", draft);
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
        localInbox={localInbox}
        teamSessionCount={teamSessions.length}
        pulseKey={pulseKey}
        onSelectRoom={selectRoom}
        onCreateRoom={() => setModal("create")}
        onAddMember={() => setModal("add")}
        onConnectPrompt={() => setConnectPromptOpen(true)}
        onManageMembers={() => setModal("members")}
        onInvitePeer={(peer) => invitePeer.mutate(peer.id)}
        onDisconnectPeer={(peerId) => disconnectPeer.mutate(peerId)}
        onOpenManualJoin={() => setCrossDeviceOpen(true)}
      />

      {/* Column 2: Central Bloome-Style Live Discussion Stream */}
      <section className="cc-chat-center">
        {room ? (
          <>
            <CollaborationRoomHeader
              room={room}
              mesh={mesh.data}
              active={active}
              localInbox={localInbox}
              centerTab={centerTab}
              actionPending={action.isPending}
              remainingRounds={remainingRounds}
              configured={configured}
              onTabChange={setCenterTab}
              onOpenInvite={() => setCrossDeviceOpen(true)}
              onStop={() => perform("stop")}
              onDiscuss={() => perform("discuss")}
            />

            {centerTab === "knowledge" ? (
              <CollaborationKnowledgeTab
                roomId={room.id}
                onCiteInChat={(docName) => {
                  setCenterTab("messages");
                  setDraft((prev) => `${prev}请参考群知识库「${docName}」 `);
                  inputRef.current?.focus();
                }}
              />
            ) : (
              <div ref={bodyRef} className="cc-messages-scroll">
                {messages.length === 0 ? (
                  <EmptyState
                    title={
                      localInbox ? t("discussion.localInbox.emptyTitle") : t("discussion.roomReady")
                    }
                    description={
                      localInbox
                        ? t("discussion.localInbox.emptyDescription")
                        : t("discussion.roomReadyHint")
                    }
                  />
                ) : (
                  messages.map((msg) => (
                    <CollaborationMessageRow
                      key={msg.id}
                      message={msg}
                      reply={msg.replyToId ? messageById.get(msg.replyToId) : undefined}
                      memberNames={memberNameById}
                      localInbox={localInbox}
                      onReply={handleReply}
                    />
                  ))
                )}

                {pendingApprovals.map((approval) => (
                  <CollaborationApproval key={approval.id} approval={approval} roomId={room.id} />
                ))}

                {!localInbox && room.status === "awaiting_decision" ? (
                  <CollaborationDecision
                    pending={action.isPending}
                    canContinue={remainingRounds && configured}
                    onDecision={perform}
                  />
                ) : null}

                {action.error ? (
                  <div className="cc-error px-1" role="alert">
                    {collaborationError(action.error)}
                  </div>
                ) : null}
              </div>
            )}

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

            <CollaborationComposer
              key={room.id}
              allowDiscussion={!localInbox && !active && remainingRounds && configured}
              localInbox={localInbox}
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
        roomId={room?.id}
        localInbox={localInbox}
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
      <ConnectAgentPromptDialog
        open={connectPromptOpen}
        mesh={mesh.data}
        roomName={room?.name}
        onOpenChange={setConnectPromptOpen}
      />
    </div>
  );
}
