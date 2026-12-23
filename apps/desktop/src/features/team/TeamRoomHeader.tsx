import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TeamRoom } from "@agentdesk/shared";
import { isTeamHost } from "./team-api";
export function TeamNavigationHeader({
  switcher,
  name,
  onMembers,
}: {
  switcher: ReactNode;
  name?: string;
  onMembers: () => void;
}) {
  const { t } = useTranslation("team");
  return (
    <header className="cc-nav">
      <Link to={isTeamHost() ? "/team" : "/welcome"} className="cc-logo">
        <img className="cc-logo-mark" src="/agentdesk.svg" alt="" />
        <span className="max-sm:sr-only">{t("access.brand")}</span>
      </Link>
      <div className="cc-nav-right min-w-0 max-sm:[&_select]:min-w-0">
        <span className="team-nav-label">{t("page.teamDevelopment")}</span>
        {!isTeamHost() ? (
          <Link to="/collaboration" className="cc-workbench-link whitespace-nowrap">
            {t("page.localChat")}
            <ChevronRight size={13} />
          </Link>
        ) : null}
        {switcher}
        <button
          className="cc-owner-avatar"
          title={name ?? t("page.teamMember")}
          onClick={onMembers}
        >
          {name?.slice(0, 1) ?? t("page.teamMember").slice(0, 1)}
        </button>
      </div>
    </header>
  );
}
export function TeamRoomHeader({
  room,
  owner,
  busy,
  onShare,
}: {
  room: TeamRoom;
  owner: boolean;
  busy: boolean;
  onShare: (kind: "invite" | "pair") => void;
}) {
  const { t } = useTranslation("team");
  return (
    <header className="team-room-header">
      <div>
        <h1>{room.name}</h1>
        <p className="team-muted">{room.goal}</p>
      </div>
      <div>
        {owner ? (
          <button className="cc-outline-button" disabled={busy} onClick={() => onShare("invite")}>
            {t("page.inviteMembers")}
          </button>
        ) : null}
        <button className="cc-primary" disabled={busy} onClick={() => onShare("pair")}>
          {t("page.connectAgent")}
        </button>
      </div>
    </header>
  );
}
