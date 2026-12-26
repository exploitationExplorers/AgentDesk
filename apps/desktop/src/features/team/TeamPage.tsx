import { TeamEntry } from "./portal/TeamPortalHost";
import { useTeamMemoryEntry } from "./use-team-memory-entry";
import { TeamConsoleView } from "./command/TeamConsoleView";
import { TeamAtlasView } from "./atlas/TeamAtlasView";
import { TeamAutomationsPanel } from "./automations/TeamAutomationsPanel";
import { TeamImportMonitorPage } from "./imports/TeamImportMonitorPage";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState, type MouseEventHandler } from "react";
import { TeamRoomHeader } from "./TeamRoomHeader";
import { TeamProjectSetupCode } from "@agentdesk/shared";
import { TeamAccessPanel } from "./TeamAccessPanel";
import { TeamAgentMounts } from "./TeamAgentMounts";
import type { TeamDetail, TeamSession, TeamOperationDraft } from "@agentdesk/shared";
import { isTeamHost, projectSessions, TeamHttpError } from "./team-api";
import "../collaboration/collaboration.css";
import "./team.css";
import { TeamWorkspaceLayout, isStudioTab } from "./TeamWorkspaceLayout";
import "./studio.css";
import { TeamCollaborationMap } from "./TeamCollaborationMap";

import { TeamProjectTabs, type TeamProjectView } from "./TeamProjectTabs";
import { TeamCommandCenter } from "./TeamCommandCenter";
import { TeamKnowledgePanel } from "./TeamKnowledgePanel";
import { TeamOperationsPanel } from "./TeamOperationsPanel";
import { TeamTaskPanel } from "./TeamTaskPanel";
import { TeamWorkspaceModals, type TeamWorkspaceModalKind } from "./TeamWorkspaceModals";
import { TeamIdentitySwitch, TeamSessionAlert } from "./TeamIdentitySwitch";
import { TeamChatConnectionNotice } from "./TeamChatConnectionNotice";
import { TeamDiscussion } from "./TeamDiscussion";
import { TeamMembers } from "./TeamMembers";
import { TeamProjectStart } from "./TeamProjectNavigation";
import type { TeamShare } from "./TeamShareDialog";
import { useTeamProjectView } from "./use-team-project-view";

import { useTeamRoomData } from "./use-team-room-data";
import { useTeamDiscussion } from "./use-team-discussion";

export function TeamPage() {
  return <TeamEntry Workspace={TeamWorkspace} />;
}
export function TeamWorkspace({
  onPortalDenied,
  portalEntry,
  memoryOnly,
  identities,
  initialView,
  change,
}: {
  onPortalDenied?: () => void;
  portalEntry?: (mode: "invite" | "setup") => void;
  memoryOnly?: boolean;
  identities: TeamSession[];
  initialView: TeamProjectView;
  change: (next?: TeamSession, tab?: TeamProjectView) => void;
}) {
  const search = useSearch({ from: "/team", shouldThrow: false }) ?? {};
  const teamHost = isTeamHost();
  const setup = teamHost ? TeamProjectSetupCode.safeParse(search.setup).data : undefined;
  const navigate = useNavigate();
  const sessions = projectSessions(identities);
  const session = identities[0];
  const selected = session?.room.id ?? "";
  const [modal, setModal] = useState<TeamWorkspaceModalKind>(
    !portalEntry && search.invite ? "join" : null,
  );
  const [shared, setShared] = useState<TeamShare>();
  const view = useTeamProjectView(initialView);
  const { tab, setTab, consoleTab, knowledgeDraft, prepareKnowledge, locateMessage } = view;
  const [operationSource, setOperationSource] = useState<{
    id: string;
    draft?: TeamOperationDraft;
    operationId?: string;
  }>();
  const [commandSource, setCommandSource] = useState<string>();
  const [agents, setAgents] = useState<{ roomId: string; memberId: string }>();
  const openAgents = (memberId = "") => setAgents({ roomId: selected, memberId });
  const [taskSourceId, setTaskSourceId] = useState<string>();
  const { detail, task, action, request, connection } = useTeamRoomData(session, tab, () => {
    setModal(null);
    setTab("tasks");
  });
  const saveSession = async (value: TeamSession) => {
    await navigate({ to: "/team", search: {}, replace: true });
    change(value);
  };
  const createTrigger = useRef<HTMLButtonElement>(null);
  const openProjectCreation: MouseEventHandler<HTMLButtonElement> = (event) => {
    if (portalEntry) return portalEntry("setup");
    createTrigger.current = event.currentTarget;
    setModal("create");
  };
  const openShare = (kind: TeamShare["kind"]) => {
    if (!session) return;
    setShared({ kind, roomId: session.room.id, memberId: session.member.id });
    setModal("share");
  };
  const revoked = connection === "revoked";
  useEffect(() => {
    if (revoked) onPortalDenied?.();
  }, [revoked, onPortalDenied]);
  const { data, canManageKnowledge, panel, back } = useTeamMemoryEntry({
    session,
    detail,
    revoked,
    memoryOnly,
    view,
  });
  const discussion = useTeamDiscussion(
    session?.token,
    detail.refetch,
    data,
    connection === "live" || connection === "polling",
  );
  const taskSource = data?.messages.find((message) => message.id === taskSourceId);
  const owner = data?.me.role === "owner";
  if (revoked && onPortalDenied) return null;
  if (panel) return panel;
  const focused = !!session && (tab === "command" || !!consoleTab);
  const error = revoked
    ? new TeamHttpError(403)
    : ((tab === "chat" && connection !== "live" && connection !== "polling"
        ? null
        : detail.error) ??
      action.error ??
      discussion.error);
  const joinProject = () => (portalEntry ? portalEntry("invite") : setModal("join"));
  const switcher = session && (
    <TeamIdentitySwitch
      current={session}
      identities={identities}
      detail={data}
      onSelect={(next) => change(next, focused ? tab : "chat")}
      onJoin={joinProject}
      onSignOut={isTeamHost() ? () => change() : undefined}
    />
  );
  const renderDiscussion = (data: TeamDetail) =>
    session && (
      <TeamDiscussion
        {...{ connection, data, discussion }}
        token={session.token}
        onOpenSop={view.locateSop}
        onOpenLesson={view.locateLesson}
        onOpenTask={view.locateTask}
        onOpenMemory={owner && canManageKnowledge ? view.locateExperience : undefined}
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
  const studio = isStudioTab(tab);
  const content = session ? (
    <>
      {back}
      {!studio && !focused && (
        <TeamRoomHeader
          room={data?.room ?? session.room}
          owner={owner}
          busy={!data}
          onShare={openShare}
        />
      )}
      {!studio && tab !== "command" && !consoleTab && (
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
      {(revoked || (tab === "chat" && !data)) && <TeamChatConnectionNotice state={connection} />}
      {error ? (
        <TeamSessionAlert
          error={error}
          onRefresh={() => void detail.refetch()}
          onRejoin={joinProject}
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
            openShare("pair");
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
          prepareKnowledge={canManageKnowledge ? prepareKnowledge : undefined}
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
          restore={view.memory}
          team={data}
          locateMessage={locateMessage}
          initialDraft={knowledgeDraft}
          experienceTaskId={view.experienceTaskId}
          canApprove={owner}
          key={[data.room.id, data.me.id, data.room.access?.revision].join(":")}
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
          {tab === "atlas" && (
            <TeamAtlasView key={data.room.id} team={data} token={session.token} navigate={setTab} />
          )}
          {tab === "automations" && (
            <TeamAutomationsPanel
              initialRunId={view.sopRunId}
              locate={view.locateLesson}
              key={data.room.id}
              team={data}
              token={session.token}
              refreshed={detail.refetch}
            />
          )}
          {tab === "imports" && <TeamImportMonitorPage team={data} token={session.token} />}
        </TeamConsoleView>
      ) : data && tab === "chat" ? (
        renderDiscussion(data)
      ) : null}
      {data && tab === "tasks" ? (
        <TeamTaskPanel
          key={data.room.id}
          data={data}
          token={session.token}
          busy={action.isPending}
          mutate={action.mutate}
          refreshed={detail.refetch}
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
          onRevokeConnection={(connectionId) =>
            action.mutate({
              path: `/connections/${connectionId}/revoke`,
              body: {},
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
    <TeamProjectStart
      invite={teamHost ? search.invite : undefined}
      onCreate={openProjectCreation}
      onJoin={joinProject}
      onAuthenticated={(authSessions) => {
        if (authSessions[0]) void saveSession(authSessions[0]);
      }}
    />
  );
  return (
    <div className="collaboration-page team-page">
      <TeamWorkspaceLayout
        {...{ focused, session, sessions, data, switcher, tab, canManageKnowledge }}
        navigate={(view) => {
          setCommandSource(undefined);
          setOperationSource(undefined);
          setTab(view);
        }}
        onSelect={(next) => {
          if (next.room.id !== selected) change(next, "chat");
          else setTab("chat");
        }}
        onCreate={openProjectCreation}
        onJoin={joinProject}
        onShare={openShare}
        onAgents={() => openAgents()}
      >
        {content}
      </TeamWorkspaceLayout>
      <TeamWorkspaceModals
        modal={modal}
        close={() => setModal(null)}
        sessions={sessions}
        data={data}
        session={session}
        taskSource={taskSource}
        invite={search.invite}
        setupCode={setup}
        shared={shared}
        clearShared={() => setShared(undefined)}
        onSaveSession={saveSession}
        onSelectSession={(existing) => change(existing)}
        returnFocus={() => createTrigger.current?.focus()}
        onPlanConfirmed={() => {
          setModal(null);
          setTab("tasks");
          void detail.refetch();
        }}
        saveTask={(input) => task.mutate(input)}
        taskBusy={task.isPending}
        taskError={task.error}
      />
    </div>
  );
}
