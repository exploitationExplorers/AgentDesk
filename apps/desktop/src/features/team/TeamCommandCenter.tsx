import { ImportReceipt } from "./imports/ImportReceipt";
import { TeamCommandReceipts } from "./TeamCommandReceipts";
import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  CommandPermissions,
  CommandNavigation,
  type CommandNavigationProps,
} from "./command/CommandNavigation";
import {
  teamCan,
  TeamMessage,
  TeamMessageContentLimit,
  TeamOperationPage,
  type TeamOperationDraft,
  type TeamSurfaceCheck,
} from "@agentdesk/shared";
import { teamRequest, teamErrorMessage } from "./team-api";
import { assignmentStatus, isTeamWorkerOnline } from "./team-task-display";
import { TeamCommandOrbit } from "./TeamCommandOrbit";
import "./command/console.css";
import { TeamCommandProposal } from "./TeamCommandProposal";

interface CommandProps extends CommandNavigationProps {
  initialSource?: string;

  token: string;
  refreshed: () => Promise<unknown>;
  openPlan: (sourceId: string) => void;
  openOperations: (sourceId: string, draft?: TeamOperationDraft) => void;
  locateMessage: (sourceId: string) => void;
}

export function TeamCommandCenter({
  team,
  initialSource,
  openAgents,
  token,
  refreshed,
  openPlan,
  openOperations,
  locateMessage,
  navigate,
  switcher,
}: CommandProps) {
  const { t } = useTranslation("team");
  const [draft, setDraft] = useState("");
  const [selected, setSelected] = useState<string | undefined>(initialSource);
  const [collapsed, setCollapsed] = useState(false);
  const [compactOpen, setCompactOpen] = useState(false);
  const [paused, setPaused] = useState(false);
  const request = useRef<{ content: string; requestId: string } | undefined>(undefined);
  const send = useMutation({
    mutationFn: async (content: string) => {
      if (request.current?.content !== content)
        request.current = { content, requestId: crypto.randomUUID() };
      return TeamMessage.parse(await teamRequest<unknown>("/messages", token, request.current));
    },
    onSuccess: async (message) => {
      request.current = undefined;
      setDraft("");
      setSelected(message.id);
      setCollapsed(false);
      setCompactOpen(true);
      await refreshed();
    },
  });
  const owner = team.me.role === "owner";
  const members = team.members.filter(
    (member) => !member.revoked && member.mount?.active !== false,
  );

  const connected = members.filter((member) => isTeamWorkerOnline(member));
  const messages = team.messages.filter((message) => message.authorKind !== "system").reverse();
  const source = messages.find((message) => message.id === selected) ?? messages[0];
  const pinSource = () => {
    if (source) setSelected(source.id);
  };
  const tasks = source ? team.tasks.filter((task) => task.sourceMessageId === source.id) : [];
  const linkedOperations = useQuery({
    queryKey: [
      "team",
      team.room.id,
      team.me.id,
      team.room.access?.revision ?? 0,
      "command-operations",
      source?.id ?? "none",
    ],
    enabled: Boolean(source?.id),
    refetchInterval: 3000,
    retry: false,
    queryFn: async ({ signal }) => {
      const query = new URLSearchParams({ sourceMessageId: source!.id });
      return TeamOperationPage.parse(
        await teamRequest<unknown>(`/operations?${query}`, token, undefined, signal),
      ).items.filter((operation) => operation.sourceMessageId === source!.id);
    },
  });
  const operations = linkedOperations.data ?? [];
  const checks = operations.flatMap((operation): TeamSurfaceCheck[] => {
    if (!("execution" in operation) || !("surfaceChecks" in operation.execution)) return [];
    return operation.execution.surfaceChecks ?? [];
  });
  const stageStatus = operations[0]
    ? t(`operations.status.${operations[0].status}`)
    : tasks.some((task) => task.status === "running")
      ? t("taskCard.status.running")
      : t("console.standby");
  const latest = operations[0];
  const completed =
    latest?.status === "completed" &&
    checks.every((check) => check.superseded || check.result?.matches);
  const progress = completed
    ? 5
    : latest && "execution" in latest
      ? 4
      : latest && "approval" in latest
        ? 3
        : latest || tasks.length
          ? 2
          : source
            ? 1
            : 0;
  const blocked =
    (latest && ["conflicted", "rejected", "revoked", "needs_review"].includes(latest.status)) ||
    checks.some((check) => !check.superseded && check.result && !check.result.matches);
  const tone = blocked ? "rose" : progress > 0 && !completed ? "amber" : "";
  const toggle = () =>
    matchMedia("(max-width:1040px)").matches
      ? setCompactOpen((value) => !value)
      : setCollapsed((value) => !value);
  const latestImport = team.messages.findLast((message) => message.importReceipt)?.importReceipt;
  const events = team.messages.filter(
    (message) => message.operationReceipt && message.replyToId === source?.id,
  );
  return (
    <section
      aria-label={t("page.tabs.command")}
      className={`team-console app-shell min-h-0 ${collapsed ? "hide-rail" : ""} ${compactOpen ? "show-rail-compact" : ""} ${paused ? "paused" : ""}`}
    >
      <CommandNavigation {...{ team, switcher, navigate, openAgents, toggle }} />
      <div className="stage">
        <div className="stage-header">
          <div>
            <h1>
              {t("console.title")}
              <span className="cloud-tag">
                {t("console.mounted", {
                  count: members.filter((member) => member.connectedAt).length,
                })}
              </span>
            </h1>
            <div className="stage-sub">{t("console.subtitle")}</div>
          </div>
          <div className="hdr-actions">
            <button className="btn-ghost" aria-pressed={paused} onClick={() => setPaused(!paused)}>
              {t(paused ? "console.play" : "console.pause")}
            </button>
            <button
              className="btn-accent"
              aria-label={t("access.manage")}
              onClick={() => openAgents()}
            >
              {t("console.add")}
            </button>
          </div>
        </div>
        <CommandPermissions team={team} />
        <div className="orbit-view">
          <TeamCommandOrbit
            members={members}
            tasks={team.tasks}
            checks={checks}
            paused={paused}
            phase={stageStatus}
            onOpen={openAgents}
          />
          <div className="composer-wrap">
            <div className="scenario-chips">
              <button className="scenario-chip" onClick={() => setDraft(t("console.orderRequest"))}>
                {t("console.order")}
              </button>
              <button className="scenario-chip" onClick={() => setDraft(t("console.crossRequest"))}>
                {t("console.cross")}
              </button>
              <button className="scenario-chip" onClick={() => navigate("imports")}>
                {t("console.import")}
              </button>
            </div>
            <form
              className="composer"
              onSubmit={(event) => {
                event.preventDefault();
                if (draft.trim() && !send.isPending) send.mutate(draft.trim());
              }}
            >
              <textarea
                disabled={send.isPending}
                maxLength={TeamMessageContentLimit}
                aria-label={t("command.request")}
                placeholder={t("console.placeholder")}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
              />
              <div className="composer-bar">
                <div className="composer-left">
                  <button type="button" className="mini-btn" onClick={() => navigate("access")}>
                    {t("console.bind")}
                  </button>
                  <button type="button" className="mini-btn" onClick={() => navigate("chat")}>
                    {t("console.discuss")}
                  </button>
                </div>
                <div className="composer-right">
                  <button
                    type="button"
                    className="env-pill"
                    onClick={() => (source ? openOperations(source.id) : navigate("operations"))}
                  >
                    {t("console.environment")}
                  </button>
                  <button
                    className="send-btn"
                    aria-label={t("command.send")}
                    disabled={send.isPending}
                  >
                    ↑
                  </button>
                </div>
              </div>
            </form>
            {send.error && (
              <p role="alert" className="text-rose-300">
                {teamErrorMessage(send.error, t("error"))}
              </p>
            )}
          </div>
        </div>
      </div>
      <aside className="right-panel">
        <div className="rail-top">
          <h2>{t("console.timeline")}</h2>
          <span className={`status-tag ${tone}`}>
            <i className={`dot ${tone}`} />
            {stageStatus}
          </span>
          <div className="min-[1041px]:hidden">
            <button aria-label={t("console.sidebar")} onClick={toggle}>
              ×
            </button>
          </div>
        </div>
        <div className="stream">
          <article className="req-bubble" key={source?.id}>
            <div className="req-meta">
              <span>
                {source
                  ? team.members.find((member) => member.id === source.authorId)?.name
                  : t("console.available")}
              </span>
              {source ? (
                <button onClick={() => locateMessage(source.id)}>{t("taskCard.source")}</button>
              ) : (
                team.me.name
              )}
            </div>
            <p className="max-h-44 overflow-auto whitespace-pre-wrap">
              {source?.content ?? t("console.help")}
            </p>
          </article>
          {latestImport && (
            <div className="timeline-item">
              <div className="tl-avatar text-violet-200">↗</div>
              <div className="tl-body">
                <ImportReceipt receipt={latestImport} />
                {teamCan(team.room, team.me, "testImport") && (
                  <button
                    className="mt-2 text-xs text-violet-300 hover:underline"
                    onClick={() => navigate("imports")}
                  >
                    {t("imports.title")} ↗
                  </button>
                )}
              </div>
            </div>
          )}
          {!events.length && !latestImport && (
            <div className="timeline-item">
              <div className="tl-avatar text-emerald-300">⛨</div>
              <div className="tl-body">
                <div className="tl-head">
                  <b>{t("console.boundary")}</b>
                  <time>{t("command.online", { count: connected.length })}</time>
                </div>
                <p>{t("console.rules")}</p>
                {!connected.length && <p>{t("command.noOnlineWorkers")}</p>}
              </div>
            </div>
          )}
          {events.map((event) => (
            <div key={event.id} className="timeline-item">
              <div className="tl-avatar">◎</div>
              <div className="tl-body">
                <div className="tl-head">
                  <b>{t("console.brain")}</b>
                  <time>{new Date(event.createdAt).toLocaleTimeString()}</time>
                </div>
                <p>{event.content}</p>
              </div>
            </div>
          ))}
          {source && (
            <div className="space-y-3">
              {messages.length > 1 && (
                <select
                  className="w-full truncate rounded-lg bg-[#1b1c25] p-2 text-xs"
                  aria-label={t("command.inbox")}
                  value={source.id}
                  onChange={(event) => setSelected(event.target.value)}
                >
                  {messages.map((message) => (
                    <option key={message.id} value={message.id}>
                      {message.seq} · {message.content.slice(0, 80)}
                    </option>
                  ))}
                </select>
              )}
              {owner && (
                <button className="btn-ghost" onClick={() => openPlan(source.id)}>
                  {t("command.match")}
                </button>
              )}
              {teamCan(team.room, team.me, "plan") && (
                <TeamCommandProposal
                  key={`${source.id}:${team.room.access?.revision ?? 0}`}
                  team={team}
                  token={token}
                  sourceId={source.id}
                  pinSource={pinSource}
                  openPlan={openPlan}
                  openOperations={openOperations}
                />
              )}

              <div className="flex items-center justify-between pt-1">
                <strong className="text-xs text-[#c2c4d1]">
                  {t("command.related", { count: tasks.length })}
                </strong>
                <button
                  type="button"
                  className="text-xs text-[#c2acff] hover:underline"
                  onClick={() => navigate("tasks")}
                >
                  {t("page.tabs.tasks")}
                </button>
              </div>
              {tasks.map((task) => (
                <div
                  key={task.id}
                  className="space-y-1 rounded-xl border border-white/10 bg-[#191a23] p-3 text-xs [overflow-wrap:anywhere]"
                >
                  <strong className="text-sm text-[#f5f5fa]">{task.title}</strong>
                  <p className="text-[#9c9eaf]">
                    {team.members.find((member) => member.id === task.assigneeId)?.name} ·{" "}
                    {t(`taskCard.status.${assignmentStatus(task)}`)}
                  </p>
                  <p className="text-[#b5b7c5]">{task.delivery?.summary ?? task.progress}</p>
                </div>
              ))}

              <TeamCommandReceipts
                operations={operations}
                openOperations={() => openOperations(source.id)}
              />
            </div>
          )}
        </div>
        <div className="rail-foot">
          <div className="progress-row">
            <span>{t("console.progress")}</span>
            <span>0{progress} / 05</span>
          </div>
          <div className="progress-track">
            {[1, 2, 3, 4, 5].map((step) => (
              <i key={step} className={step <= progress ? "done" : ""} />
            ))}
          </div>
          <button
            className="cta-full"
            onClick={() => (source ? openOperations(source.id) : navigate("imports"))}
          >
            {t(source ? "page.linkOperation" : "console.start")}
          </button>
        </div>
      </aside>
    </section>
  );
}
