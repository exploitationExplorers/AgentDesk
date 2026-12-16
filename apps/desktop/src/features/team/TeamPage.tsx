import { TeamConsoleView } from "./command/TeamConsoleView";
import { TeamImportMonitorPage } from "./imports/TeamImportMonitorPage";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState, type MouseEventHandler } from "react";
import { useTranslation } from "react-i18next";
import { TeamNavigationHeader, TeamRoomHeader } from "./TeamRoomHeader";
import { teamCan } from "@agentdesk/shared";
import { TeamAccessPanel } from "./TeamAccessPanel";
import { TeamAgentMounts } from "./TeamAgentMounts";
import type { TeamDetail, TeamSession, TeamTaskInput, TeamOperationDraft } from "@agentdesk/shared";
import { isTeamHost, projectSessions, TeamHttpError, teamRequest } from "./team-api";
import "../collaboration/collaboration.css";
import "./team.css";
import { TeamCollaborationMap } from "./TeamCollaborationMap";

import { TeamProjectTabs, type TeamProjectView } from "./TeamProjectTabs";
import { TeamCommandCenter } from "./TeamCommandCenter";
import { TeamKnowledgePanel } from "./TeamKnowledgePanel";
import { TeamTaskForm } from "./TeamTaskForm";
import { TeamTaskPlanEditor } from "./TeamTaskPlanEditor";
import { TeamOperationsPanel } from "./TeamOperationsPanel";
import { TeamTaskPanel } from "./TeamTaskPanel";
import { TeamProjectCreationDialog } from "./TeamProjectCreationDialog";
import { TeamJoinForm } from "./TeamJoinForm";
import { TeamModal } from "./TeamModal";
import { TeamIdentitySwitch, TeamSessionAlert } from "./TeamIdentitySwitch";
import { TeamDiscussion } from "./TeamDiscussion";
import { TeamMembers } from "./TeamMembers";
import { TeamProjectNavigation, TeamProjectStart } from "./TeamProjectNavigation";
import { useTeamShare, TeamShareDialog, type TeamShare } from "./TeamShareDialog";
import { useTeamIdentities } from "./use-team-identities";
import { useTeamDiscussion } from "./use-team-discussion";

export function TeamPage() {
  const { current, identities, view: initialView, change } = useTeamIdentities();
  // Remount across identities so drafts and approvals stay scoped.
  return (
    <TeamWorkspace
      key={`${current?.room.id}:${current?.member.id}`}
      {...{ identities, initialView, change }}
    />
  );
}

function TeamWorkspace({
  identities,
  initialView,
  change,
}: {
  identities: TeamSession[];
  initialView: TeamProjectView;
  change: (next?: TeamSession, tab?: TeamProjectView) => void;
}) {
  const { t } = useTranslation("team");
  const search = useSearch({ strict: false }) as { invite?: string };
  const navigate = useNavigate();
  const sessions = projectSessions(identities);
  const session = identities[0];
  const selected = session?.room.id ?? "";
  const [modal, setModal] = useState<"create" | "join" | "task" | "plan" | "share" | null>(
    search.invite ? "join" : null,
  );
  const [shared, setShared] = useState<TeamShare>();
  const [tab, setTab] = useState<TeamProjectView>(initialView);
  const [operationSource, setOperationSource] = useState<{
    id: string;
    draft?: TeamOperationDraft;
    operationId?: string;
  }>();
  const [commandSource, setCommandSource] = useState<string>();
  const [agents, setAgents] = useState<{ roomId: string; memberId: string }>();
  const openAgents = (memberId = "") => setAgents({ roomId: selected, memberId });
  const [taskSourceId, setTaskSourceId] = useState<string>();
  const [messageToLocate, setMessageToLocate] = useState<string>();
  useEffect(() => {
    if (tab !== "chat" || !messageToLocate) return;
    document.getElementById(`team-message-${messageToLocate}`)?.focus();
    setMessageToLocate(undefined);
  }, [tab, messageToLocate]);
  const locateMessage = (messageId: string) => {
    setMessageToLocate(messageId);
    setTab("chat");
  };
  const request = <T,>(path: string, body?: unknown) => teamRequest<T>(path, session?.token, body);
  const detail = useQuery({
    queryKey: ["team", selected, session?.member.id],
    queryFn: () => request<TeamDetail>("/room"),
    enabled: !!session,
    refetchInterval: 2500,
    retry: false,
  });
  const saveSession = async (value: TeamSession) => {
    await navigate({ to: "/team", search: {}, replace: true });
    change(value);
  };
  const createTrigger = useRef<HTMLButtonElement>(null);
  const openProjectCreation: MouseEventHandler<HTMLButtonElement> = (event) => {
    createTrigger.current = event.currentTarget;
    setModal("create");
  };
  const task = useMutation({
    mutationFn: (input: TeamTaskInput) => request("/tasks", input),
    onSuccess: () => {
      setModal(null);
      setTab("tasks");
      void detail.refetch();
    },
  });
  const action = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) => request(path, body),
    onError: (error) => {
      if (error instanceof TeamHttpError && error.status === 409) void detail.refetch();
    },
    onSuccess: () => {
      void detail.refetch();
    },
  });
  const share = useTeamShare(session?.token, (value) => {
    setShared(value);
    setModal("share");
  });
  const discussion = useTeamDiscussion(session?.token, detail.refetch);
  const data = detail.data;
  const taskSource = data?.messages.find((message) => message.id === taskSourceId);
  const owner = data?.me.role === "owner";
  const canManageKnowledge = !!data && teamCan(data.room, data.me, "knowledge");
  const consoleTab =
    tab === "imports" || tab === "access" || (tab === "chat" && isTeamHost()) ? tab : undefined;
  useEffect(() => {
    if (data && tab === "knowledge" && !canManageKnowledge) setTab("access");
  }, [data, tab, canManageKnowledge]);
  const focused = !!session && (tab === "command" || !!consoleTab);
  const error = detail.error ?? action.error ?? discussion.error ?? share.error;
  const switcher = session && (
    <TeamIdentitySwitch
      current={session}
      identities={identities}
      detail={data}
      onSelect={(next) => change(next, focused ? tab : "chat")}
      onJoin={() => setModal("join")}
      onSignOut={isTeamHost() ? () => change() : undefined}
    />
  );
  const renderDiscussion = (data: TeamDetail) => (
    <TeamDiscussion
      data={data}
      discussion={discussion}
      onMessageAction={(messageAction, messageId, operationId) => {
        if (messageAction === "command") {
          setCommandSource(messageId);
          setTab("command");
          return;
        }
        if (messageAction === "operations") {
          setOperationSource({ id: messageId, operationId });
          setTab("operations");
          return;
        }
        setTaskSourceId(messageId);
        setModal(messageAction);
      }}
    />
  );
  return (
    <div className="collaboration-page team-page">
      {!focused && (
        <TeamNavigationHeader
          switcher={switcher}
          name={data?.me.name}
          onMembers={() => setTab("members")}
        />
      )}
      <div className={focused ? "flex min-h-0 flex-1 flex-col" : "cc-workspace team-workspace"}>
        {!focused && (
          <TeamProjectNavigation
            sessions={sessions}
            selectedRoomId={selected}
            onSelectRoom={(roomId) => {
              const next = sessions.find((item) => item.room.id === roomId);
              if (next && roomId !== selected) change(next);
              setTab("chat");
              setOperationSource(undefined);
            }}
            onOpenDiscussion={() => setTab("chat")}
            onOpenTasks={() => setTab("tasks")}
            onCreate={openProjectCreation}
            onJoin={() => setModal("join")}
          />
        )}
        <main
          className={focused ? "team-main flex-1 bg-[#0b0c12] text-white" : "cc-main team-main"}
        >
          {session ? (
            <>
              {!focused && (
                <TeamRoomHeader
                  room={data?.room ?? session.room}
                  owner={owner}
                  busy={share.isPending}
                  onShare={share.mutate}
                />
              )}
              {tab !== "command" && !consoleTab && (
                <TeamProjectTabs
                  switcher={focused && switcher}
                  focused={focused}
                  canManageKnowledge={canManageKnowledge}
                  selected={tab}
                  onSelect={(item) => {
                    setCommandSource(undefined);
                    if (item === "operations") setOperationSource(undefined);
                    setTab(item);
                  }}
                />
              )}
              {error ? (
                <TeamSessionAlert
                  error={error}
                  onRefresh={() => void detail.refetch()}
                  onRejoin={() => setModal("join")}
                  onRemove={() => change()}
                />
              ) : null}
              {data && agents?.roomId === data.room.id && (
                <TeamAgentMounts
                  team={data}
                  token={session.token}
                  refreshed={detail.refetch}
                  selected={agents.memberId}
                  close={() => setAgents(undefined)}
                  connect={() => {
                    setAgents(undefined);
                    share.mutate("pair");
                  }}
                />
              )}
              {data && tab === "command" && (
                <TeamCommandCenter
                  key={data.room.id}
                  team={data}
                  token={session.token}
                  refreshed={detail.refetch}
                  switcher={switcher}
                  navigate={setTab}
                  initialSource={commandSource}
                  openAgents={openAgents}
                  locateMessage={locateMessage}
                  openOperations={(id, draft) => {
                    setOperationSource({ id, draft });
                    setTab("operations");
                  }}
                  openPlan={(id) => {
                    setTaskSourceId(id);
                    setModal("plan");
                  }}
                />
              )}
              {data && canManageKnowledge && tab === "knowledge" && (
                <TeamKnowledgePanel
                  canApprove={owner}
                  key={data.room.id}
                  roomId={data.room.id}
                  memberId={data.me.id}
                  token={session.token}
                />
              )}
              {data && tab === "map" && (
                <TeamCollaborationMap key={data.room.id} team={data} sessionToken={session.token} />
              )}
              {data && consoleTab ? (
                <TeamConsoleView
                  active={consoleTab}
                  team={data}
                  switcher={switcher}
                  navigate={setTab}
                  openAgents={openAgents}
                >
                  {tab === "access" && (
                    <TeamAccessPanel
                      key={data.room.id}
                      team={data}
                      token={session.token}
                      refreshed={detail.refetch}
                      openAgents={() => openAgents()}
                      openKnowledge={() => setTab("knowledge")}
                    />
                  )}
                  {tab === "imports" && <TeamImportMonitorPage team={data} token={session.token} />}
                  {tab === "chat" && renderDiscussion(data)}
                </TeamConsoleView>
              ) : data && tab === "chat" ? (
                renderDiscussion(data)
              ) : null}
              {data && tab === "tasks" ? (
                <TeamTaskPanel
                  data={data}
                  token={session.token}
                  busy={action.isPending}
                  mutate={action.mutate}
                  locateMessage={locateMessage}
                  onAssign={() => {
                    setTaskSourceId(undefined);
                    setModal("task");
                  }}
                />
              ) : null}
              {data && tab === "operations" ? (
                <TeamOperationsPanel
                  key={data.room.id}
                  detail={data}
                  token={session.token}
                  source={data.messages.find((message) => message.id === operationSource?.id)}
                  operationId={operationSource?.operationId}
                  initialDraft={operationSource?.draft}
                  clearSource={() => setOperationSource(undefined)}
                  onLocateSource={locateMessage}
                  onChanged={() => void detail.refetch()}
                />
              ) : null}
              {data && tab === "members" ? (
                <TeamMembers
                  data={data}
                  sessionToken={session.token}
                  busy={action.isPending}
                  onRevokeAgent={(memberId) =>
                    action.mutate({
                      path: `/members/${memberId}/revoke`,
                      body: { connectionOnly: true },
                    })
                  }
                  onRemoveMember={(memberId) =>
                    action.mutate({
                      path: `/members/${memberId}/revoke`,
                      body: { connectionOnly: false },
                    })
                  }
                  onRevokeInvites={() => action.mutate({ path: "/invites/revoke", body: {} })}
                  onLeave={() => change()}
                  onAddRepository={async (input) => {
                    await request("/repositories", input);
                    void detail.refetch();
                  }}
                />
              ) : null}
            </>
          ) : (
            <TeamProjectStart onCreate={openProjectCreation} onJoin={() => setModal("join")} />
          )}
        </main>
      </div>
      {modal === "create" ? (
        <TeamProjectCreationDialog
          existingSessions={sessions}
          onCreated={saveSession}
          onOpenExisting={(existing) => change(existing)}
          onClose={() => setModal(null)}
          returnFocus={() => createTrigger.current?.focus()}
        />
      ) : null}
      {modal === "join" ? (
        <TeamModal title={t("dialogs.joinProject")} close={() => setModal(null)}>
          <TeamJoinForm invite={search.invite} onJoined={saveSession} />
        </TeamModal>
      ) : null}
      {modal === "plan" && data && session && taskSource && (
        <TeamModal title={t("dialogs.taskPlan")} close={() => setModal(null)}>
          <TeamTaskPlanEditor
            team={data}
            token={session.token}
            source={taskSource}
            onConfirmed={() => {
              setModal(null);
              setTab("tasks");
              void detail.refetch();
            }}
          />
        </TeamModal>
      )}
      {modal === "task" && data ? (
        <TeamModal title={t("dialogs.assignTask")} close={() => setModal(null)}>
          <TeamTaskForm
            sourceMessage={taskSource}
            detail={data}
            save={(input) => task.mutate(input)}
            busy={task.isPending}
            error={task.error}
          />
        </TeamModal>
      ) : null}
      {modal === "share" && shared ? (
        <TeamShareDialog
          shared={shared}
          onClose={() => {
            setShared(undefined);
            setModal(null);
          }}
        />
      ) : null}
    </div>
  );
}
