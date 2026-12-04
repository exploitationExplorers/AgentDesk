import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Users, ClipboardList, ArrowUp, CornerUpLeft, X, ChevronRight } from "lucide-react";
import type { TeamDetail, TeamRoomInput, TeamSession, TeamTaskInput } from "@agentdesk/shared";
import { Markdown } from "../../components/Markdown";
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
import { TeamRepositories } from "./TeamRepositories";
import { TeamOperationsPanel } from "./TeamOperationsPanel";
import { TeamMobileDevices } from "./TeamMobileDevices";
import { TeamTaskCard } from "./TeamTaskCard";
import { TeamProjectForm } from "./TeamProjectForm";
import { TeamJoinForm } from "./TeamJoinForm";
import { TeamModal } from "./TeamModal";
import { isTeamWorkerOnline } from "./team-task-display";

export function TeamPage() {
  const { t, i18n } = useTranslation("team");
  const search = useSearch({ strict: false }) as { invite?: string };
  const navigate = useNavigate(),
    client = useQueryClient();
  const [sessions, setSessions] = useState(readTeamSessions);
  const [selected, setSelected] = useState(() => readTeamSessions()[0]?.room.id ?? "");
  const session = sessions.find((item) => item.room.id === selected);
  const [modal, setModal] = useState<"create" | "join" | "task" | "plan" | "share" | null>(
    search.invite ? "join" : null,
  );
  const [code, setCode] = useState(search.invite ?? ""),
    [name, setName] = useState("");
  const [shared, setShared] = useState<{
    kind: "invite" | "pair";
    text: string;
    expiresAt: string;
  }>();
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
  const [draft, setDraft] = useState(""),
    [reply, setReply] = useState<string | undefined>();
  const [mentions, setMentions] = useState<string[]>([]);
  const bottom = useRef<HTMLDivElement>(null);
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
  const send = useMutation({
    mutationFn: ({ content, requestId }: { content: string; requestId: string }) =>
      request("/messages", { content, requestId, replyToId: reply, mentionIds: mentions }),
    onSuccess: () => {
      setDraft("");
      setReply(undefined);
      setMentions([]);
      void detail.refetch().then(() => bottom.current?.scrollIntoView({ block: "end" }));
    },
  });
  const data = detail.data;
  const owner = data?.me.role === "owner";
  const error = detail.error ?? action.error ?? send.error ?? share.error;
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
        <aside className="cc-rail" aria-label={t("page.teamNavigation")}>
          <button className="cc-rail-item" onClick={() => setTab("chat")}>
            <Users />
            <span>{t("page.discussion")}</span>
          </button>
          <button className="cc-rail-item" onClick={() => setTab("tasks")}>
            <ClipboardList />
            <span>{t("page.tasks")}</span>
          </button>
          <button className="cc-rail-item" onClick={() => setModal("create")}>
            <Plus />
            <span>{t("page.newProject")}</span>
          </button>
        </aside>
        <aside className="cc-sidebar team-sidebar">
          <div className="cc-sidebar-heading">
            <h1>{t("page.projectRooms")}</h1>
          </div>
          <div className="team-sidebar-actions">
            <button className="cc-outline-button" onClick={() => setModal("create")}>
              <Plus size={16} />
              {t("page.createProject")}
            </button>
            <button className="cc-text-button" onClick={() => setModal("join")}>
              {t("page.joinWithInvite")}
            </button>
          </div>
          <div className="cc-sidebar-scroll">
            {sessions.map((item) => (
              <button
                key={item.room.id}
                className={`cc-room-item ${selected === item.room.id ? "is-selected" : ""}`}
                onClick={() => {
                  setSelected(item.room.id);
                  setTab("chat");
                  setOperationSource(undefined);
                }}
              >
                <span className="cc-room-icon">
                  <Users size={20} />
                </span>
                <span>
                  <b>{item.room.name}</b>
                  <small>
                    {item.member.name} · {t("page.teamProject")}
                  </small>
                </span>
              </button>
            ))}
            {!sessions.length ? (
              <p className="team-muted team-pad">{t("page.emptyRooms")}</p>
            ) : null}
          </div>
        </aside>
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
                <>
                  <div className="team-messages" aria-label={t("page.projectMessages")}>
                    {!data.messages.length ? (
                      <p className="team-muted">{t("page.emptyMessages")}</p>
                    ) : null}
                    {data.messages.map((message) => (
                      <article
                        className={`cc-message ${message.authorKind === "system" ? "team-system" : ""}`}
                        key={message.id}
                        id={`team-message-${message.id}`}
                        tabIndex={-1}
                      >
                        <span className="cc-owner-avatar">
                          {message.authorKind === "system"
                            ? "·"
                            : data.members
                                .find((member) => member.id === message.authorId)
                                ?.name.slice(0, 1)}
                        </span>
                        <div className="cc-message-content">
                          <div className="cc-who">
                            <b>
                              {message.authorKind === "system"
                                ? t("page.systemActivity")
                                : data.members.find((member) => member.id === message.authorId)
                                    ?.name}
                              {message.authorKind === "agent" ? ` ${t("page.agentSuffix")}` : ""}
                            </b>
                            <span>
                              {new Date(message.createdAt).toLocaleTimeString(i18n.language, {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          </div>
                          <div className="cc-bubble">
                            {message.replyToId ? (
                              <a
                                className="cc-quote"
                                href={`#team-message-${message.replyToId}`}
                                onClick={(event) => {
                                  event.preventDefault();
                                  document
                                    .getElementById(`team-message-${message.replyToId}`)
                                    ?.scrollIntoView({ block: "center" });
                                }}
                              >
                                {t("page.quote")}
                                {data.messages
                                  .find((item) => item.id === message.replyToId)
                                  ?.content.slice(0, 120)}
                              </a>
                            ) : null}
                            <Markdown>{message.content}</Markdown>
                            {message.mentionIds.map((id) => (
                              <small key={id}>
                                {" "}
                                @{data.members.find((member) => member.id === id)?.name}
                              </small>
                            ))}
                          </div>
                          {message.authorKind !== "system" ? (
                            <div className="team-message-actions">
                              {owner && (
                                <button
                                  type="button"
                                  className="cc-reply-button"
                                  onClick={() => {
                                    setTaskSourceId(message.id);
                                    setModal("task");
                                  }}
                                >
                                  <ClipboardList size={12} />
                                  {t("page.assignFromMessage")}
                                </button>
                              )}
                              {owner && (
                                <button
                                  type="button"
                                  className="cc-reply-button"
                                  onClick={() => {
                                    setTaskSourceId(message.id);
                                    setModal("plan");
                                  }}
                                >
                                  {t("page.draftPlan")}
                                </button>
                              )}
                              <button
                                className="cc-reply-button"
                                onClick={() => setReply(message.id)}
                              >
                                <CornerUpLeft size={12} />
                                {t("page.quoteAction")}
                              </button>
                              <button
                                className="cc-reply-button"
                                onClick={() => {
                                  setOperationSource(message.id);
                                  setTab("operations");
                                }}
                              >
                                {t("page.linkOperation")}
                              </button>
                            </div>
                          ) : null}
                        </div>
                      </article>
                    ))}
                    <div ref={bottom} />
                  </div>
                  <form
                    className="team-composer"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (draft.trim() && !send.isPending)
                        send.mutate({ content: draft.trim(), requestId: crypto.randomUUID() });
                    }}
                  >
                    {reply ? (
                      <div className="cc-composer-reply">
                        {t("page.quote")}
                        {data.messages
                          .find((message) => message.id === reply)
                          ?.content.slice(0, 80)}
                        <button
                          aria-label={t("page.cancelQuote")}
                          type="button"
                          onClick={() => setReply(undefined)}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ) : null}
                    <label className="team-sr" htmlFor="team-draft">
                      {t("page.sendToProject")}
                    </label>
                    <textarea
                      id="team-draft"
                      placeholder={t("page.messagePlaceholder")}
                      value={draft}
                      maxLength={12000}
                      onChange={(event) => setDraft(event.target.value)}
                      rows={2}
                    />
                    <div className="team-compose-bottom">
                      <select
                        aria-label={t("page.mentionMember")}
                        value=""
                        onChange={(event) => {
                          if (event.target.value && !mentions.includes(event.target.value))
                            setMentions([...mentions, event.target.value]);
                        }}
                      >
                        <option value="">@ {t("page.mentionMember")}</option>
                        {data.members
                          .filter((member) => !member.revoked)
                          .map((member) => (
                            <option key={member.id} value={member.id}>
                              {member.name}
                            </option>
                          ))}
                      </select>
                      <span>
                        {mentions.map((id) => (
                          <button
                            type="button"
                            key={id}
                            onClick={() => setMentions(mentions.filter((value) => value !== id))}
                          >
                            @{data.members.find((member) => member.id === id)?.name} ×
                          </button>
                        ))}
                      </span>
                      <button
                        aria-label={t("page.sendMessage")}
                        disabled={send.isPending || !draft.trim()}
                      >
                        <ArrowUp size={19} />
                      </button>
                    </div>
                  </form>
                </>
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
                <section className="team-members">
                  {isTeamHost() && window.location.protocol === "https:" && (
                    <TeamMobileDevices
                      key={session.token}
                      roomId={data.room.id}
                      memberId={data.me.id}
                      token={session.token}
                    />
                  )}
                  <p className="team-muted">{t("page.membersDescription")}</p>
                  {data.members.map((member) => (
                    <article key={member.id}>
                      <div>
                        <b>
                          {member.name}
                          {member.role === "owner" ? t("page.ownerSuffix") : ""}
                        </b>
                        <p>
                          {member.revoked
                            ? t("page.permissionRevoked")
                            : (member.executor ?? t("page.notPairedAgent"))}{" "}
                          {member.connectedAt
                            ? `· ${t("page.recentConnection", { date: new Date(member.connectedAt).toLocaleString(i18n.language) })}`
                            : ""}
                        </p>
                        {member.connectedAt && !member.revoked ? (
                          <p className="team-muted">
                            {isTeamWorkerOnline(member)
                              ? t("page.workerOnline")
                              : t("page.workerOffline")}
                          </p>
                        ) : null}
                      </div>
                      {!member.revoked && (owner || member.id === data.me.id) ? (
                        <div>
                          {member.id === data.me.id || owner ? (
                            <button
                              disabled={action.isPending}
                              onClick={() => {
                                if (confirm(t("page.revokeAgentConfirm", { name: member.name })))
                                  action.mutate({
                                    path: `/members/${member.id}/revoke`,
                                    body: { connectionOnly: true },
                                  });
                              }}
                            >
                              {t("page.revokeAgent")}
                            </button>
                          ) : null}
                          {owner && member.role !== "owner" ? (
                            <button
                              disabled={action.isPending}
                              onClick={() => {
                                if (confirm(t("page.removeMemberConfirm", { name: member.name })))
                                  action.mutate({
                                    path: `/members/${member.id}/revoke`,
                                    body: { connectionOnly: false },
                                  });
                              }}
                            >
                              {t("page.removeMember")}
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </article>
                  ))}
                  {owner ? (
                    <button
                      className="cc-text-button"
                      disabled={action.isPending}
                      onClick={() => {
                        if (confirm(t("page.revokeInvitesConfirm")))
                          action.mutate({ path: "/invites/revoke", body: {} });
                      }}
                    >
                      {t("page.revokeInvites")}
                    </button>
                  ) : null}
                  <button className="cc-text-button" onClick={exit}>
                    {t("page.leaveSession")}
                  </button>
                  <TeamRepositories
                    key={data.room.id}
                    room={data.room}
                    owner={owner}
                    addRepository={async (input) => {
                      await request("/repositories", input);
                      void detail.refetch();
                    }}
                  />
                </section>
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
      {modal === "plan" &&
        data &&
        session &&
        data.messages.find((message) => message.id === taskSourceId) && (
          <TeamModal title={t("dialogs.taskPlan")} close={() => setModal(null)}>
            <TeamTaskPlanEditor
              team={data}
              token={session.token}
              source={data.messages.find((message) => message.id === taskSourceId)!}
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
            sourceMessage={data.messages.find((message) => message.id === taskSourceId)}
            detail={data}
            save={(input) => task.mutate(input)}
            busy={task.isPending}
            error={task.error}
          />
        </TeamModal>
      ) : null}
      {modal === "share" && shared ? (
        <TeamModal
          title={t(shared.kind === "pair" ? "page.connectAgent" : "page.inviteDialogTitle")}
          close={() => {
            setShared(undefined);
            setModal(null);
          }}
        >
          <p className="cc-modal-note">
            {t("page.shareSingleUse", {
              date: new Date(shared.expiresAt).toLocaleString(i18n.language),
            })}
          </p>
          <textarea
            aria-label={
              shared.kind === "pair" ? t("page.agentPairingCode") : t("page.projectInviteLink")
            }
            className="team-share"
            readOnly
            value={shared.text}
            onFocus={(event) => event.target.select()}
          />
          {shared.kind === "pair" ? (
            <>
              <p>{t("page.runOnTerminal")}</p>
              <code className="team-command">
                {isTeamHost() ? "agentdesk-team pair --server " : "agentdesk team pair --server "}
                {isTeamHost() ? window.location.origin : t("page.teamServerPlaceholder")}
              </code>
              <p className="cc-modal-note">{t("page.pairingInstructions")}</p>
              {isTeamHost() ? (
                <p>
                  <a href="/downloads/TEAM-GUIDE.txt" target="_blank" rel="noreferrer">
                    {t("page.connectorGuide")}
                  </a>
                </p>
              ) : null}
            </>
          ) : (
            <p className="cc-modal-note">{t("page.httpsRequired")}</p>
          )}
        </TeamModal>
      ) : null}
    </div>
  );
}
