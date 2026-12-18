import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  CommandPermissions,
  CommandNavigation,
  type CommandNavigationProps,
} from "./command/CommandNavigation";
import { CommandActivityRail } from "./command/CommandActivityRail";
import {
  TeamMessage,
  TeamMessageContentLimit,
  TeamOperationPage,
  type TeamOperationDraft,
  type TeamSurfaceCheck,
} from "@agentdesk/shared";
import { teamRequest, teamErrorMessage } from "./team-api";
import { isTeamWorkerOnline } from "./team-task-display";
import { TeamCommandOrbit } from "./TeamCommandOrbit";
import "./command/console.css";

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
  const pendingApprovals = operations.filter(
    (item) => item.status === "pending" || item.status === "needs_review",
  ).length;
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
      <CommandActivityRail
        team={team}
        token={token}
        owner={owner}
        connectedCount={connected.length}
        messages={messages}
        source={source}
        onSelectSource={setSelected}
        pinSource={pinSource}
        tasks={tasks}
        operations={operations}
        events={events}
        latestImport={latestImport}
        stageStatus={stageStatus}
        tone={tone}
        progress={progress}
        pendingApprovals={pendingApprovals}
        toggle={toggle}
        navigate={navigate}
        openPlan={openPlan}
        openOperations={openOperations}
        locateMessage={locateMessage}
      />
    </section>
  );
}
