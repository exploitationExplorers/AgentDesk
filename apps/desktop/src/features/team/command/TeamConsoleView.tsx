import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  CommandNavigation,
  CommandPermissions,
  type CommandNavigationProps,
} from "./CommandNavigation";
import { isTeamWorkerOnline } from "../team-task-display";
import { nodeColor } from "./orbit-painter";
import { TeamAgentIcon } from "./TeamAgentIcon";

export function TeamConsoleView({
  active,
  children,
  ...navigation
}: CommandNavigationProps & {
  active: "access" | "atlas" | "automations" | "chat" | "imports";
  children: ReactNode;
}) {
  const { t } = useTranslation("team");
  const [panel, setPanel] = useState("");
  const { team, navigate } = navigation;
  const toggle = () =>
    setPanel((current) =>
      current ? "" : matchMedia("(max-width:1040px)").matches ? "show-rail-compact" : "hide-rail",
    );
  const agents = team.members.filter(
    (member) => !member.revoked && member.connectedAt && member.mount?.active !== false,
  );
  const events = team.messages
    .filter(
      (message) =>
        message.importReceipt || message.operationReceipt || message.authorKind === "agent",
    )
    .slice(-20)
    .reverse();
  return (
    <section
      className={`team-console app-shell min-h-0 ${panel} ${active === "imports" ? "monitor-layout" : ""}`}
    >
      <CommandNavigation
        {...navigation}
        active={active}
        toggle={active === "imports" ? () => navigate("command") : toggle}
      />
      {active === "imports" ? (
        children
      ) : (
        <>
          <div className="stage">
            <div className="stage-header">
              <div>
                <h1>
                  {t(
                    active === "chat"
                      ? "console.chat"
                      : active === "atlas"
                        ? "atlas.title"
                        : active === "automations"
                          ? "automations.title"
                          : "page.tabs.access",
                  )}
                  <span className="cloud-tag">
                    {t("console.mounted", { count: agents.length })}
                  </span>
                </h1>
                <div className="stage-sub">
                  {t(
                    active === "chat"
                      ? "console.subtitle"
                      : active === "atlas"
                        ? "atlas.subtitle"
                        : active === "automations"
                          ? "automations.subtitle"
                          : "access.help",
                  )}
                </div>
              </div>
            </div>
            <CommandPermissions team={team} />
            {active === "chat" ? (
              <div className="chat-view visible">
                <div className="chat-roster">
                  <span className="roster-chip">
                    <i className="dot" />
                    {team.me.name}
                  </span>
                  {agents.map((member, index) => (
                    <span key={member.id} className="roster-chip">
                      <TeamAgentIcon
                        executor={member.executor}
                        fallback={member.name}
                        size={16}
                        color={nodeColor(index)}
                      />
                      <b style={{ color: nodeColor(index) }}>{member.executor}</b>
                      {member.name} · {t(`access.surfaces.${member.mount?.surface ?? "code"}`)}
                    </span>
                  ))}
                </div>
                {children}
              </div>
            ) : (
              children
            )}
          </div>
          <aside className="right-panel">
            <div className="rail-top">
              <h2>{t("console.timeline")}</h2>
              <span className="status-tag">
                <i className="dot" />
                {t("command.online", {
                  count: agents.filter((member) => isTeamWorkerOnline(member)).length,
                })}
              </span>
              <div className="min-[1041px]:hidden">
                <button onClick={toggle} aria-label={t("console.sidebar")}>
                  ×
                </button>
              </div>
            </div>
            <div className="stream">
              <div className="req-bubble">
                <div className="req-meta">{team.room.name}</div>
                {team.room.goal}
              </div>
              <div className="rail-activity-header">
                <span>{t("console.recentActivity")}</span>
              </div>
              {events.map((message) => {
                const author = team.members.find((member) => member.id === message.authorId);
                return (
                  <div className="timeline-item" key={message.id}>
                    <div className="tl-avatar">
                      {author?.executor ? (
                        <TeamAgentIcon
                          executor={author.executor}
                          fallback={author.name}
                          size={18}
                        />
                      ) : (
                        "◎"
                      )}
                    </div>
                    <div className="tl-body">
                      <div className="tl-head">
                        <b>
                          {message.authorKind === "system"
                            ? t("page.systemActivity")
                            : author?.name}
                        </b>
                        <time>{new Date(message.createdAt).toLocaleTimeString()}</time>
                      </div>
                      <p>
                        {message.importReceipt
                          ? t(`imports.stage.${message.importReceipt.stage}`)
                          : message.content}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="rail-foot">
              <button
                type="button"
                className="rail-approval-bar"
                onClick={() => navigate("operations")}
              >
                <span>⛨ {t("console.approvalCenter")}</span>
                <span className="rail-approval-count">{t("page.tabs.operations")} ›</span>
              </button>
              <button className="cta-full" onClick={() => navigate("tasks")}>
                {t("page.tabs.tasks")} →
              </button>
            </div>
          </aside>
        </>
      )}
    </section>
  );
}
