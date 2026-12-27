import { GlassSurface, LiquidBackdrop, Button } from "@agentdesk/ui";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { TeamSession } from "@agentdesk/shared";
import type { LayoutProps } from "./TeamWorkspaceLayout";
import {
  Bot,
  Boxes,
  Files,
  Network,
  LayoutDashboard,
  Users,
  ShieldCheck,
  Workflow,
  Plus,
  LogIn,
  Sun,
  Moon,
  UserPlus,
  MessagesSquare,
  PanelsTopLeft,
  Map,
  ChevronRight,
} from "lucide-react";
import { isTeamHost } from "./team-api";
import { CommandPermissions } from "./command/CommandNavigation";
import { TeamOrbit } from "./TeamOrbit";
import { TeamMemoryLink } from "./TeamMemoryLink";
import { ChatSections } from "./TeamChatSections";

const tools = [
  ["command", LayoutDashboard],
  ["members", Users],
  ["map", Network],
  ["atlas", Map],
  ["access", ShieldCheck],
  ["operations", PanelsTopLeft],
  ["automations", Workflow],
  ["imports", Files],
] as const;

interface StudioProps extends Omit<LayoutProps, "focused"> {
  session: TeamSession;
  tab: "chat" | "knowledge" | "tasks";
}

export function TeamStudio({
  session,
  sessions,
  data,
  switcher,
  tab,
  canManageKnowledge,
  navigate,
  onSelect,
  onCreate,
  onJoin,
  onShare,
  onAgents,
  children,
}: StudioProps) {
  const { t } = useTranslation("team");
  const [permissions, setPermissions] = useState(false);
  const [night, setNight] = useState(false);
  const room = data?.room ?? session.room;
  return (
    <div className="studio flex min-h-0 flex-1 flex-col md:flex-row" data-night={night}>
      <LiquidBackdrop />
      <GlassSurface asChild>
        <aside
          className="studio-side flex shrink-0 flex-col gap-3 border-r p-4 md:w-64"
          aria-label={t("page.teamNavigation")}
        >
          <div className="studio-brand flex items-center gap-2 px-2">
            <img src="/agentdesk.svg" width="38" height="38" alt="" />
            {t("access.brand")}
          </div>
          <div className="studio-room-list">
            <div className="studio-label flex items-center gap-1">
              <span className="mr-auto">{t("page.projectRooms")}</span>
              <button
                onClick={onJoin}
                aria-label={t("page.joinWithInvite")}
                title={t("page.joinWithInvite")}
              >
                <LogIn size={16} />
              </button>
              <button
                onClick={onCreate}
                aria-label={t("page.createProject")}
                title={t("page.createProject")}
              >
                <Plus size={18} />
              </button>
            </div>
            <nav
              className="studio-rooms flex gap-1.5 overflow-auto md:flex-col"
              aria-label={t("page.projectRooms")}
            >
              {sessions.map((item, index) => (
                <button
                  key={item.room.id}
                  onClick={() => onSelect(item)}
                  aria-current={item.room.id === room.id ? "true" : undefined}
                  aria-label={
                    item.room.id === room.id
                      ? t("page.discussion") + " · " + item.room.name
                      : item.room.name
                  }
                  title={item.room.name}
                >
                  <span className="studio-avatar">
                    {index % 2 ? <Boxes size={19} /> : <MessagesSquare size={19} />}
                  </span>
                  <span className="truncate">{item.room.name}</span>
                </button>
              ))}
            </nav>
          </div>
          <nav
            aria-label={t("page.projectViews")}
            className="studio-tools flex min-h-0 gap-1 overflow-auto md:flex-1 md:flex-col"
          >
            <div className="studio-label">{t("connect.tools")}</div>
            {canManageKnowledge && <TeamMemoryLink openMemory={() => navigate("memory")} />}
            {tools.map(([view, Icon]) => (
              <button
                key={view}
                aria-label={t(`page.tabs.${view}`)}
                title={t(`page.tabs.${view}`)}
                onClick={() => navigate(view)}
              >
                <Icon size={17} />
                <span>{t(`page.tabs.${view}`)}</span>
              </button>
            ))}
            <button onClick={onAgents} disabled={!data}>
              <Bot size={17} />
              {t("console.mount")}
            </button>
            {!isTeamHost() && (
              <Link to="/collaboration">
                <MessagesSquare size={17} />
                {t("page.localChat")}
                <ChevronRight size={14} />
              </Link>
            )}
          </nav>
          <div className="studio-account flex items-center gap-2">
            <span className="studio-avatar">
              {(data?.me.name ?? session.member.name).slice(0, 1)}
            </span>
            {switcher}
          </div>
        </aside>
      </GlassSurface>
      <GlassSurface asChild>
        <main className="studio-main flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="studio-heading shrink-0 border-b px-5 pt-4 md:px-7">
            <TeamOrbit view={tab} night={night} />
            <div className="team-room-header flex items-center justify-between gap-3 pb-3">
              <div className="min-w-0">
                <h1 className="truncate text-lg font-semibold" title={room.name}>
                  {room.name}
                </h1>
                <p className="truncate text-sm text-muted" title={room.goal}>
                  {room.goal}
                </p>
              </div>
              <div className="studio-actions flex shrink-0 gap-2">
                <Button
                  variant="secondary"
                  aria-label={t(night ? "connect.day" : "connect.night")}
                  title={t(night ? "connect.day" : "connect.night")}
                  onClick={() => setNight(!night)}
                >
                  {night ? <Sun size={17} /> : <Moon size={17} />}
                </Button>
                <Button
                  variant="secondary"
                  aria-label={t("connect.permissions")}
                  title={t("connect.permissions")}
                  aria-controls="chat-permissions"
                  aria-expanded={permissions}
                  onClick={() => setPermissions(!permissions)}
                >
                  <ShieldCheck size={18} />
                </Button>
                {data?.me.role === "owner" && (
                  <Button
                    variant="secondary"
                    aria-label={t("page.inviteMembers")}
                    onClick={() => onShare("invite")}
                  >
                    <UserPlus size={17} />
                    <span className="max-sm:hidden">{t("page.inviteMembers")}</span>
                  </Button>
                )}
              </div>
            </div>
            <div id="chat-permissions" hidden={!permissions}>
              {data && <CommandPermissions team={data} />}
            </div>
            <ChatSections
              active={tab}
              knowledge={canManageKnowledge}
              navigate={navigate}
              connect={() => onShare("pair")}
              busy={!data}
            />
          </header>
          <section className="studio-body flex min-h-0 flex-1 flex-col" data-view={tab}>
            {children}
          </section>
        </main>
      </GlassSurface>
    </div>
  );
}
