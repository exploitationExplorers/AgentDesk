import { Link } from "@tanstack/react-router";
import {
  FolderGit2,
  GraduationCap,
  Code2,
  HardDrive,
  PanelsTopLeft,
  House,
  MessageSquare,
  Newspaper,
  PanelLeftClose,
  PanelLeftOpen,
  Rocket,
  Repeat2,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  UsersRound,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { HealthInfo } from "@agentdesk/shared";
import { StatusDot, Tooltip, cn, GlassSurface, GlassSelection } from "@agentdesk/ui";
import { WorkbenchAvatarButton } from "./WorkbenchAvatarButton";

const navigationItems = [
  { to: "/welcome", labelKey: "navigation.home", icon: House },
  { to: "/collaboration", labelKey: "navigation.collaboration", icon: UsersRound },
  { to: "/", labelKey: "navigation.bot", icon: MessageSquare },
  { to: "/code", labelKey: "navigation.code", icon: Code2 },
  { to: "/session-hub", labelKey: "navigation.sessions", icon: PanelsTopLeft },
  { to: "/projects", labelKey: "navigation.projects", icon: FolderGit2 },
  { to: "/deploy", labelKey: "navigation.deploy", icon: Rocket },
  { to: "/feed", labelKey: "navigation.feed", icon: Newspaper },
  { to: "/learning", labelKey: "navigation.learning", icon: GraduationCap },
  { to: "/workflows", labelKey: "navigation.workflows", icon: Workflow },
  { to: "/automations", labelKey: "navigation.automations", icon: Repeat2 },
  { to: "/skills", labelKey: "navigation.skills", icon: Sparkles },
  { to: "/disk", labelKey: "navigation.disk", icon: HardDrive },
] as const;

function WorkbenchNavItem({
  to,
  active,
  label,
  icon: Icon,
  collapsed,
  alert,
}: {
  to: string;
  active: boolean;
  label: string;
  icon: LucideIcon;
  collapsed: boolean;
  alert?: boolean;
}) {
  const link = (
    <Link
      to={to}
      aria-label={collapsed ? label : undefined}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex h-10 shrink-0 items-center gap-3 rounded-xl px-2.5 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand focus-visible:-outline-offset-2",
        active ? "text-brand" : "text-muted hover:bg-surface-2/70 hover:text-fg",
        collapsed && "h-10 w-10 justify-center self-center px-0",
      )}
    >
      <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} />
      {collapsed ? null : <span className="truncate">{label}</span>}
      {alert ? (
        <span
          className={cn(
            "h-2 w-2 shrink-0 rounded-full bg-warning",
            collapsed ? "absolute right-1 top-1" : "ml-auto",
          )}
        />
      ) : null}
    </Link>
  );
  return collapsed ? <Tooltip content={label}>{link}</Tooltip> : link;
}

type WorkbenchSidebarProps = {
  pathname: string;
  avatar: string;
  desktopCollapsed: boolean;
  mobileNavOpen: boolean;
  allowCollapse: boolean;
  lowDisk: boolean;
  pendingActions: number;
  pendingConversationId?: string | null;
  health?: HealthInfo;
  healthUnavailable: boolean;
  onToggleSidebar: () => void;
  onOpenSearch: () => void;
  onCloseMobile: () => void;
};

export function WorkbenchSidebar({
  pathname,
  avatar,
  desktopCollapsed,
  mobileNavOpen,
  allowCollapse,
  lowDisk,
  pendingActions,
  pendingConversationId,
  health,
  healthUnavailable,
  onToggleSidebar,
  onOpenSearch,
  onCloseMobile,
}: WorkbenchSidebarProps) {
  const { t, i18n } = useTranslation("workbench");
  const navCollapsed = desktopCollapsed && !mobileNavOpen;
  const collapseLabel = t(navCollapsed ? "navigation.expand" : "navigation.collapse");
  const pendingActionsLabel = t("pending.actions", { count: pendingActions });
  const healthLabel = health ? t("health.ready", { count: health.providers }) : t("health.pending");

  return (
    <GlassSurface asChild>
      <aside
        lang={i18n.resolvedLanguage}
        className={cn(
          "lb-navigation fixed inset-y-3 left-3 z-50 min-h-0 shrink-0 flex-col overflow-visible px-2 py-3 lg:relative lg:inset-auto lg:z-20 lg:flex",
          mobileNavOpen ? "flex w-[240px]" : "hidden",
          desktopCollapsed ? "lg:w-[64px]" : "lg:w-[256px]",
        )}
      >
        <div
          className={cn(
            "mb-3 flex min-h-10 shrink-0 items-center gap-2 px-1.5",
            navCollapsed && "flex-col justify-center gap-3 px-0",
          )}
        >
          <WorkbenchAvatarButton avatar={avatar} />
          {navCollapsed ? null : (
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-[14px] font-semibold tracking-tight">AgentDesk</p>
              <p className="truncate text-[11px] text-subtle">{t("brand.description")}</p>
            </div>
          )}
          <div
            className={cn("flex shrink-0 items-center gap-0.5", navCollapsed && "flex-col gap-1.5")}
          >
            {allowCollapse ? (
              <Tooltip content={collapseLabel}>
                <button
                  type="button"
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-muted hover:bg-surface-2 hover:text-fg"
                  onClick={onToggleSidebar}
                  aria-label={collapseLabel}
                >
                  {navCollapsed ? (
                    <PanelLeftOpen className="h-4 w-4" />
                  ) : (
                    <PanelLeftClose className="h-4 w-4" />
                  )}
                </button>
              </Tooltip>
            ) : null}
            <Tooltip content={t("navigation.search")}>
              <button
                type="button"
                onClick={onOpenSearch}
                aria-label={t("navigation.search")}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-muted hover:bg-surface-2 hover:text-fg"
              >
                <Search className="h-4 w-4" />
              </button>
            </Tooltip>
          </div>
        </div>

        <nav
          aria-label={t("navigation.label")}
          className="relative flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain py-1 [scrollbar-width:none]"
          onClick={onCloseMobile}
        >
          <GlassSelection selector="[aria-current=page]" />
          {navigationItems.map((item) => (
            <WorkbenchNavItem
              key={item.to}
              to={item.to}
              active={item.to === "/" ? pathname === "/" : pathname.startsWith(item.to)}
              label={t(item.labelKey)}
              collapsed={navCollapsed}
              icon={item.icon}
              alert={item.to === "/disk" && lowDisk}
            />
          ))}
        </nav>

        <div className="lb-navigation-footer relative mt-3 flex shrink-0 flex-col gap-1 border-t border-border/40 pt-3">
          <GlassSelection selector="[aria-current=page]" />
          {pendingConversationId ? (
            <Link
              to="/"
              search={{ c: pendingConversationId }}
              title={t("pending.openConversation")}
              aria-label={t("pending.openConversation")}
              className={cn(
                "mb-1 flex items-center gap-2 rounded-xl bg-surface-2 px-2.5 py-2 text-xs text-brand",
                navCollapsed && "justify-center px-0",
              )}
              onClick={onCloseMobile}
            >
              <MessageSquare className="h-4 w-4 shrink-0" />
              {navCollapsed ? null : <span>{t("pending.conversation")}</span>}
            </Link>
          ) : pendingActions ? (
            <div
              className={cn(
                "mb-1 flex items-center gap-2 rounded-xl bg-warning/10 px-2.5 py-2 text-[12px] text-warning",
                navCollapsed && "justify-center px-0",
              )}
              title={pendingActionsLabel}
            >
              <ShieldAlert className="h-4 w-4 shrink-0" />
              {navCollapsed ? null : <span>{pendingActionsLabel}</span>}
            </div>
          ) : null}
          <WorkbenchNavItem
            to="/settings"
            active={pathname.startsWith("/settings")}
            label={t("navigation.settings")}
            icon={Settings}
            collapsed={navCollapsed}
          />
          <Tooltip content={healthLabel}>
            <span
              className={cn(
                "mt-1 flex h-8 items-center gap-2 px-2.5 text-[11.5px] text-subtle",
                navCollapsed && "justify-center px-0",
              )}
            >
              <StatusDot status={health ? "success" : healthUnavailable ? "error" : "running"} />
              {!navCollapsed && (health ? `v${health.version}` : t("health.shortPending"))}
            </span>
          </Tooltip>
        </div>
      </aside>
    </GlassSurface>
  );
}
