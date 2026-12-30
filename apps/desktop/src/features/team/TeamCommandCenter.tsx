import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { WorkDesk } from "./work/WorkDesk";
import { MemoryReviewCenter } from "./reviews/MemoryReviewCenter";
import { ProjectInbox } from "./command/ProjectInbox";
import { CommandComposer } from "./command/CommandComposer";
import {
  CommandPermissions,
  CommandNavigation,
  type CommandNavigationProps,
} from "./command/CommandNavigation";
import { CommandActivityRail } from "./command/CommandActivityRail";
import {
  fetchSourceOperations,
  summarizeCommandRequestProgress,
} from "./command/command-request-progress";
import {
  teamCan,
  teamRole,
  type TeamProjectTodo,
  type ProjectKnowledgeInput,
  type TeamOperationDraft,
} from "@agentdesk/shared";
import { TeamDispatchPanel } from "./command/TeamDispatchPanel";
import { isTeamHost, teamRequest } from "./team-api";
import { isTeamWorkerOnline } from "./team-task-display";
import { TeamCommandOrbit } from "./TeamCommandOrbit";
import { useTeamReminders } from "./use-team-reminders";
import "./command/console.css";

interface CommandProps extends CommandNavigationProps {
  openSop: (id: string) => void;
  openTodo: (item: TeamProjectTodo) => void;
  prepareKnowledge?: (draft: ProjectKnowledgeInput) => void;
  initialSource?: string;
  token: string;
  refreshed: () => Promise<unknown>;
  openPlan: (sourceId: string) => void;
  openOperations: (sourceId: string, draft?: TeamOperationDraft) => void;
  locateMessage: (sourceId: string) => void;
}

export function TeamCommandCenter({
  team,
  prepareKnowledge,
  initialSource,
  openSop,
  openTodo,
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
  const [planSource, setPlanSource] = useState<{ id: string; includeKnowledge: boolean }>();
  const [selected, setSelected] = useState<string | undefined>(initialSource);
  const [collapsed, setCollapsed] = useState(false);
  const [compactOpen, setCompactOpen] = useState(false);
  const [paused, setPaused] = useState(false);
  const owner = team.me.role === "owner";
  const opsAssistant = teamRole(team.me) === "operations" && teamCan(team.room, team.me, "plan");
  const ownerReminders = useTeamReminders({
    roomId: team.room.id,
    memberId: team.me.id,
    token,
    owner,
    refreshed,
  });
  const members = team.members.filter(
    (member) => !member.revoked && member.mount?.active !== false,
  );

  const connected = members.filter((member) => isTeamWorkerOnline(member));
  const messages = team.messages.filter((message) => message.authorKind !== "system").reverse();
  const source = messages.find((message) => message.id === selected) ?? messages[0];
  const pinSource = () => {
    if (source) setSelected(source.id);
  };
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
    queryFn: ({ signal }) =>
      fetchSourceOperations(
        source!.id,
        (query, pageSignal) =>
          teamRequest<unknown>(`/operations?${query}`, token, undefined, pageSignal),
        signal,
      ),
  });
  const operationsState = !source?.id
    ? "ready"
    : linkedOperations.isError
      ? "error"
      : linkedOperations.isSuccess
        ? "ready"
        : "loading";
  const summary = summarizeCommandRequestProgress({
    sourceId: source?.id,
    tasks: team.tasks,
    operations: operationsState === "ready" ? (linkedOperations.data ?? []) : [],
    operationsState,
  });
  const { tasks, operations, checks, progress, tone, pendingApprovals } = summary;
  const stageStatus =
    summary.status === "standby"
      ? t("console.standby")
      : t(`console.requestStatus.${summary.status}`);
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
              {t(opsAssistant ? "opsStudio.label" : "console.title")}
              <span className="cloud-tag">
                {t("console.mounted", {
                  count: members.filter((member) => member.connectedAt).length,
                })}
              </span>
            </h1>
            <div className="stage-sub">
              {t(opsAssistant ? "opsStudio.intro" : "console.subtitle")}
            </div>
          </div>
          <div className="hdr-actions">
            {(opsAssistant || owner) && (
              <WorkDesk
                key={[team.room.id, team.me.id, team.room.access?.revision].join(":")}
                team={team}
                token={token}
                openSop={openSop}
              />
            )}
            <MemoryReviewCenter
              key={["reviews", team.room.id, team.me.id, team.room.access?.revision].join(":")}
              team={team}
              token={token}
            />
            {owner && team.me.id === team.room.ownerId && (
              <ProjectInbox
                key={["inbox", team.room.id, team.me.id, team.room.access?.revision].join(":")}
                team={team}
                token={token}
                locate={openTodo}
                locateMessage={locateMessage}
              />
            )}
            {isTeamHost() &&
              teamCan(team.room, team.me, "plan") &&
              teamCan(team.room, team.me, "knowledge") && (
                <TeamDispatchPanel
                  key={["dispatch", team.room.id, team.me.id, team.room.access?.revision].join(":")}
                  team={team}
                  token={token}
                  locate={locateMessage}
                />
              )}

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
          <CommandComposer
            key={`${team.me.id}:${team.room.access?.revision ?? 0}`}
            token={token}
            roomId={team.room.id}
            prepareKnowledge={prepareKnowledge}
            operations={opsAssistant}
            canAssess={teamCan(team.room, team.me, "knowledge")}
            canAsk={teamCan(team.room, team.me, "plan")}
            navigate={navigate}
            showOperations={() => (source ? openOperations(source.id) : navigate("operations"))}
            onPosted={(id, plan) => {
              setPlanSource(plan ? { id, ...plan } : undefined);
              setSelected(id);
              setCollapsed(false);
              setCompactOpen(true);
              void refreshed();
            }}
          />
        </div>
      </div>
      <CommandActivityRail
        team={team}
        token={token}
        owner={owner}
        connectedCount={connected.length}
        messages={messages}
        source={source}
        onSelectSource={(id) => {
          setPlanSource(undefined);
          setSelected(id);
        }}
        autoPlan={source && source.id === planSource?.id ? planSource : undefined}
        onPlanStarted={() => setPlanSource(undefined)}
        pinSource={pinSource}
        tasks={tasks}
        operations={operations}
        events={events}
        latestImport={latestImport}
        stageStatus={stageStatus}
        tone={tone}
        progress={progress}
        pendingApprovals={pendingApprovals}
        ownerReminders={owner ? ownerReminders : undefined}
        toggle={toggle}
        navigate={navigate}
        openPlan={openPlan}
        openOperations={openOperations}
        locateMessage={locateMessage}
      />
    </section>
  );
}
