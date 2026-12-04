import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Plus } from "lucide-react";
import type { TeamDetail, TeamRoomInput, TeamSession, TeamTaskInput } from "@agentdesk/shared";
import { http } from "../../lib/http";
import {
  isTeamHost,
  readTeamSessions,
  storeTeamSessions,
  TeamHttpError,
  teamErrorMessage,
  teamRequest,
} from "./team-api";
import "../collaboration/collaboration.css";
import "./team.css";
import { TeamCollaborationMap } from "./TeamCollaborationMap";

import { TeamTaskForm } from "./TeamTaskForm";
import { TeamTaskPlanEditor } from "./TeamTaskPlanEditor";
import { TeamOperationsPanel } from "./TeamOperationsPanel";
import { TeamTaskCard } from "./TeamTaskCard";
import { TeamProjectForm } from "./TeamProjectForm";
import { TeamJoinForm } from "./TeamJoinForm";
import { TeamModal } from "./TeamModal";
import { TeamDiscussion } from "./TeamDiscussion";
import { TeamMembers } from "./TeamMembers";
import { TeamProjectNavigation } from "./TeamProjectNavigation";
import { TeamShareDialog } from "./TeamShareDialog";
import type { TeamShare } from "./TeamShareDialog";
import { useTeamDiscussion } from "./use-team-discussion";

export function TeamPage() {
  const { t } = useTranslation("team");
  const search = useSearch({ strict: false }) as { invite?: string };
  const navigate = useNavigate();
  const client = useQueryClient();
  const [sessions, setSessions] = useState(readTeamSessions);
  const [selected, setSelected] = useState(() => readTeamSessions()[0]?.room.id ?? "");
  const session = sessions.find((item) => item.room.id === selected);
  const [modal, setModal] = useState<"create" | "join" | "task" | "plan" | "share" | null>(
    search.invite ? "join" : null,
  );
  const [code, setCode] = useState(search.invite ?? "");
  const [name, setName] = useState("");
  const [shared, setShared] = useState<TeamShare>();
  const [tab, setTab] = useState<"chat" | "map" | "tasks" | "operations" | "members">("chat");
  const [operationSource, setOperationSource] = useState<string>();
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
  const saveSession = (value: TeamSession) => {
    const next = [value, ...sessions.filter((item) => item.room.id !== value.room.id)];
    storeTeamSessions(next);
    setSessions(next);
    setSelected(value.room.id);
    setTab("chat");
    setOperationSource(undefined);
    setModal(null);
    void navigate({ to: "/team", search: {}, replace: true });
    setCode("");
  };
  const create = useMutation({
    mutationFn: ({ input, adminKey }: { input: TeamRoomInput; adminKey: string }) =>
      isTeamHost()
        ? teamRequest<TeamSession>("/create", adminKey, input)
        : http.post<TeamSession>("/team/rooms", input),
    onSuccess: saveSession,
  });
  const join = useMutation({
    mutationFn: () => teamRequest<TeamSession>("/join", undefined, { code, name }),
    onSuccess: saveSession,
  });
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
  const share = useMutation({
    mutationFn: async (kind: "invite" | "pair") => {
      const value = await request<{ code: string; expiresAt: string }>(
        kind === "invite" ? "/invites" : "/pairing-code",
        {},
      );
      return {
        kind,
        expiresAt: value.expiresAt,
        text:
          kind === "invite"
            ? `${window.location.origin}${window.location.pathname}#/team?invite=${encodeURIComponent(value.code)}`
            : value.code,
      };
    },
    onSuccess: (value) => {
      setShared(value);
      setModal("share");
    },
  });
  const discussion = useTeamDiscussion(session?.token, detail.refetch);
  const data = detail.data;
  const taskSource = data?.messages.find((message) => message.id === taskSourceId);
  const owner = data?.me.role === "owner";
  const error = detail.error ?? action.error ?? discussion.error ?? share.error;
  const exit = () => {
    const next = sessions.filter((item) => item.room.id !== selected);
    storeTeamSessions(next);
    setSessions(next);
    setSelected(next[0]?.room.id ?? "");
    setOperationSource(undefined);
    client.removeQueries({ queryKey: ["team", selected] });
  };
  return (
    <div className="collaboration-page team-page">
      <header className="cc-nav">
        <Link to={isTeamHost() ? "/team" : "/welcome"} className="cc-logo">
          <img className="cc-logo-mark" src="/agentdesk.svg" alt="" />
          <span>AgentDesk</span>
        </Link>
        <div className="cc-nav-right">
          <span className="team-nav-label">{t("page.teamDevelopment")}</span>
          {!isTeamHost() ? (
            <Link to="/collaboration" className="cc-workbench-link">
              {t("page.localChat")}
              <ChevronRight size={13} />
            </Link>
          ) : null}
          <button
            className="cc-owner-avatar"
            title={data?.me.name ?? t("page.teamMember")}
            onClick={() => setTab("members")}
          >
            {data?.me.name.slice(0, 1) ?? t("page.teamMember").slice(0, 1)}
          </button>
        </div>
      </header>
      <div className="cc-workspace team-workspace">
        <TeamProjectNavigation
          sessions={sessions}
          selectedRoomId={selected}
          onSelectRoom={(roomId) => {
            setSelected(roomId);
            setTab("chat");
            setOperationSource(undefined);
          }}
          onOpenDiscussion={() => setTab("chat")}
          onOpenTasks={() => setTab("tasks")}
          onCreate={() => setModal("create")}
          onJoin={() => setModal("join")}
        />
        <main className="cc-main team-main">
          {session ? (
            <>
              <header className="team-room-header">
                <div>
                  <h1>{data?.room.name ?? session.room.name}</h1>
                  <p className="team-muted">{data?.room.goal}</p>
                </div>
                <div>
                  {owner ? (
                    <button
                      className="cc-outline-button"
                      disabled={share.isPending}
                      onClick={() => share.mutate("invite")}
                    >
                      {t("page.inviteMembers")}
                    </button>
                  ) : null}
                  <button
                    className="cc-primary"
                    disabled={share.isPending}
                    onClick={() => share.mutate("pair")}
                  >
                    {t("page.connectAgent")}
                  </button>
                </div>
              </header>
              <nav className="team-tabs max-[760px]:flex-wrap" aria-label={t("page.projectViews")}>
                {(["chat", "map", "tasks", "operations", "members"] as const).map((item) => (
                  <button
                    key={item}
                    aria-pressed={tab === item}
                    onClick={() => {
                      if (item === "operations") setOperationSource(undefined);
                      setTab(item);
                    }}
                  >
                    {t(`page.tabs.${item}`)}
                  </button>
                ))}
              </nav>
              {error ? (
                <div role="alert" className="cc-action-error">
                  <span>{teamErrorMessage(error, t("error"))}</span>
                  <button onClick={() => void detail.refetch()}>{t("page.refresh")}</button>
                  <button onClick={exit}>{t("page.removeBrowserSession")}</button>
                </div>
              ) : null}
              {data && tab === "map" && (
                <TeamCollaborationMap key={data.room.id} team={data} sessionToken={session.token} />
              )}
              {data && tab === "chat" ? (
                <TeamDiscussion
                  data={data}
                  discussion={discussion}
                  onMessageAction={(messageAction, messageId) => {
                    if (messageAction === "operations") {
                      setOperationSource(messageId);
                      setTab("operations");
                      return;
                    }
                    setTaskSourceId(messageId);
                    setModal(messageAction);
                  }}
                />
              ) : null}
              {data && tab === "tasks" ? (
                <section className="team-tasks">
                  <div className="team-task-top">
                    <p>{t("page.taskFlow")}</p>
                    {owner ? (
                      <button
                        className="cc-primary"
                        onClick={() => {
                          setTaskSourceId(undefined);
                          setModal("task");
                        }}
                      >
                        <Plus size={16} />
                        {t("page.assignTask")}
                      </button>
                    ) : null}
                  </div>
                  {!data.tasks.length ? <p className="team-muted">{t("page.emptyTasks")}</p> : null}
                  {data.tasks.map((item) => (
                    <TeamTaskCard
                      onLocateSource={locateMessage}
                      key={item.id}
                      task={item}
                      token={session!.token}
                      detail={data}
                      busy={action.isPending}
                      control={(controlAction) =>
                        action.mutate({
                          path: `/tasks/${item.id}/control`,
                          body: { action: controlAction },
                        })
                      }
                      review={(input) =>
                        action.mutate({
                          path: `/tasks/${item.id}/review`,
                          body: input,
                        })
                      }
                    />
                  ))}
                </section>
              ) : null}
              {data && tab === "operations" ? (
                <TeamOperationsPanel
                  key={data.room.id}
                  detail={data}
                  token={session.token}
                  source={data.messages.find((message) => message.id === operationSource)}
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
                  onLeave={exit}
                  onAddRepository={async (input) => {
                    await request("/repositories", input);
                    void detail.refetch();
                  }}
                />
              ) : null}
            </>
          ) : (
            <div className="cc-empty-state">
              <h1>{t("page.emptyTitle")}</h1>
              <div className="cc-pair-card">
                <h2>{t("page.emptyHeading")}</h2>
                <p>{t("page.emptyDescription")}</p>
                <button className="cc-primary" onClick={() => setModal("create")}>
                  {t("page.createRoom")}
                </button>
                <button className="cc-text-button" onClick={() => setModal("join")}>
                  {t("page.haveInvite")}
                </button>
              </div>
            </div>
          )}
        </main>
      </div>
      {modal === "create" ? (
        <TeamModal title={t("dialogs.createProject")} close={() => setModal(null)}>
          <TeamProjectForm
            busy={create.isPending}
            error={create.error}
            save={(input, adminKey) => create.mutate({ input, adminKey })}
          />
        </TeamModal>
      ) : null}
      {modal === "join" ? (
        <TeamModal title={t("dialogs.joinProject")} close={() => setModal(null)}>
          <TeamJoinForm
            name={name}
            code={code}
            busy={join.isPending}
            error={join.error}
            onNameChange={setName}
            onCodeChange={setCode}
            onSubmit={() => join.mutate()}
          />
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
