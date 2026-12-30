import type { ReactNode } from "react";
import { BookOpen, ListChecks } from "lucide-react";
import { TeamMemoryLink } from "../TeamMemoryLink";
import { teamCan, teamGrant, teamRole, type TeamDetail } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";
import { isTeamHost } from "../team-api";
import { isTeamWorkerOnline } from "../team-task-display";
import type { TeamProjectView } from "../TeamProjectTabs";

const MEMBER_AVATAR_TONES = [
  "linear-gradient(135deg,#8ff3dc,#38bdf8)",
  "linear-gradient(135deg,#c7b6ff,#818cf8)",
  "linear-gradient(135deg,#fde68a,#f59e0b)",
  "linear-gradient(135deg,#fbcfe8,#f472b6)",
];

export interface CommandNavigationProps {
  team: TeamDetail;
  switcher: ReactNode;
  navigate: (view: TeamProjectView) => void;
  openAgents: (id?: string) => void;
}
export function CommandNavigation({
  team,
  switcher,
  navigate,
  openAgents,
  toggle,
  active = "command",
}: CommandNavigationProps & { toggle: () => void; active?: TeamProjectView }) {
  const { t } = useTranslation("team");
  const canManageKnowledge = teamCan(team.room, team.me, "knowledge");
  const openMemory = () => navigate("memory");
  const activeMembers = team.members.filter((member) => !member.revoked);
  const onlineCount = activeMembers.filter((member) => isTeamWorkerOnline(member)).length;
  return (
    <>
      <header className="topbar">
        <div className="brand-group">
          <div className="brand-logo">
            <img src="/agentdesk.svg" alt="" />
            <span>{t("access.brand")}</span>
          </div>
          <span className="slash">/</span>
          <button className="project-pill" onClick={() => navigate("members")}>
            <span className="truncate">{team.room.name}</span> ▾
          </button>
          <span className="cloud-tag hide-compact">
            <i className="dot" />
            {t(isTeamHost() ? "console.cloud" : "console.local")}
          </span>
        </div>
        <nav className="nav-tabs" aria-label={t("page.projectViews")}>
          {(["command", "chat", "access"] as const).map((view) => (
            <button
              key={view}
              aria-label={t(`page.tabs.${view}`)}
              aria-pressed={view === active}
              onClick={() => navigate(view)}
            >
              {view === "chat" ? t("console.chat") : t(`page.tabs.${view}`)}
              {view === "chat" && <span className="badge">{team.messages.length}</span>}
            </button>
          ))}
          {canManageKnowledge && <TeamMemoryLink openMemory={openMemory} />}
        </nav>
        <div className="account-switcher">
          <div className="role-select-wrap">
            <span className="avatar">{team.me.name.slice(0, 1)}</span>
            {switcher}
          </div>
        </div>
      </header>
      <aside className="rail">
        <div className="rail-section-label">
          <span>{t("console.workspace")}</span>
        </div>
        {(
          [
            ["command", "◎"],
            ["atlas", "◈"],
            ["chat", "▤"],
            ["automations", "⚙"],
            ["access", "⛨"],
          ] as const
        ).map(([view, symbol]) => (
          <button
            key={view}
            className={view === active ? "active" : ""}
            onClick={() => navigate(view)}
          >
            <span className="rail-glyph" aria-hidden="true">
              {symbol}
            </span>
            <span className="rail-text">{t(`console.rail.${view}`)}</span>
            {view === "chat" && team.messages.length > 0 && (
              <span className="rail-badge">{team.messages.length}</span>
            )}
          </button>
        ))}
        <button onClick={() => navigate("tasks")} title={t("page.tabs.tasks")}>
          <ListChecks size={16} aria-hidden />
          <span className="rail-text">{t("connect.tasks")}</span>
        </button>
        {canManageKnowledge && (
          <>
            <button onClick={() => navigate("knowledge")} title={t("page.tabs.knowledge")}>
              <BookOpen size={16} aria-hidden />
              <span className="rail-text">{t("connect.knowledge")}</span>
            </button>
            <TeamMemoryLink openMemory={openMemory} />
          </>
        )}
        <button
          className={active === "imports" ? "active" : ""}
          onClick={() => navigate("imports")}
        >
          <span className="rail-glyph" aria-hidden="true">
            ◉
          </span>
          <span className="rail-text">{t("console.watch")}</span>
        </button>
        {active !== "command" && (
          <button onClick={() => navigate("operations")}>
            <span className="rail-glyph" aria-hidden="true">
              ⧉
            </span>
            <span className="rail-text">{t("page.tabs.operations")}</span>
          </button>
        )}

        <div className="rail-members">
          <div className="rail-section-label">
            <span>{t("console.teamMembers")}</span>
            <span className="rail-online-count">
              {t("console.onlineCount", { count: onlineCount })}
            </span>
          </div>
          <div className="rail-member-list">
            {activeMembers.slice(0, 6).map((member, index) => {
              const online = member.id === team.me.id || isTeamWorkerOnline(member);
              const isMe = member.id === team.me.id;
              return (
                <button
                  key={member.id}
                  type="button"
                  className={`rail-member-row ${isMe ? "current" : ""}`}
                  onClick={() => openAgents(member.id)}
                >
                  <span
                    className="rail-member-avatar"
                    style={{
                      background: MEMBER_AVATAR_TONES[index % MEMBER_AVATAR_TONES.length],
                    }}
                  >
                    {member.name.slice(0, 1)}
                    <i className={`rail-member-dot ${online ? "online" : ""}`} />
                  </span>
                  <span className="rail-member-info">
                    <b>{member.name}</b>
                    <small>{t(`access.roles.${teamRole(member)}`)}</small>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="spacer" />
        <button className="rail-connect" onClick={() => openAgents()}>
          <span className="rail-glyph" aria-hidden="true">
            ＋
          </span>
          <span className="rail-connect-copy">
            <span className="rail-text">{t("console.mount")}</span>
            <small className="rail-connect-hint">{t("connect.hint")}</small>
          </span>
        </button>
        {active !== "imports" && active !== "atlas" && (
          <button onClick={toggle}>
            <span className="rail-glyph" aria-hidden="true">
              ◫
            </span>
            <span className="rail-text">{t("console.sidebar")}</span>
          </button>
        )}
      </aside>
    </>
  );
}

export function CommandPermissions({ team }: { team: TeamDetail }) {
  const { t } = useTranslation("team");
  const role = teamRole(team.me);
  const owner = role === "owner";
  return (
    <div className="role-banner">
      <div>
        <strong>
          {t("console.signedIn")}
          {team.me.name} · {t(`access.roles.${role}`)}
        </strong>
        <span className="ml-2 text-[var(--soft)]">
          {t(owner ? "console.owner" : "console.member")}
        </span>
      </div>
      <div className="perm-pills">
        {(["testOrder", "productionOrder", "plan"] as const).map((capability) => {
          const grant = teamGrant(team.room, role, capability);
          return (
            <span
              className={`perm-chip ${grant === "review" ? "approval" : grant}`}
              key={capability}
            >
              {t(`access.actions.${capability}`)} · {t(`access.grants.${grant}`)}
            </span>
          );
        })}
      </div>
    </div>
  );
}
