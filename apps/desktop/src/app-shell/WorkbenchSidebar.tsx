import { Link } from "@tanstack/react-router";
import {
  BrainCircuit,
  FolderGit2,
  GraduationCap,
  Code2,
  HardDrive,
  Inbox,
  PanelsTopLeft,
  House,
  MessageSquare,
  Newspaper,
  Radar,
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

const navigationGroups = [
  {
    id: "workspace",
    labelKey: "navigation.groups.workspace",
    items: [
      { to: "/dashboard", labelKey: "navigation.home", icon: House },
      { to: "/inbox", labelKey: "navigation.inbox", icon: Inbox },
      { to: "/collaboration", labelKey: "navigation.collaboration", icon: UsersRound },
      { to: "/memory", labelKey: "navigation.memory", icon: BrainCircuit },
      { to: "/", labelKey: "navigation.bot", icon: MessageSquare },
      { to: "/code", labelKey: "navigation.code", icon: Code2 },
      { to: "/session-hub", labelKey: "navigation.sessions", icon: PanelsTopLeft },
    ],
  },
  {
    id: "build",
    labelKey: "navigation.groups.build",
    items: [
      { to: "/projects", labelKey: "navigation.projects", icon: FolderGit2 },
      { to: "/deploy", labelKey: "navigation.deploy", icon: Rocket },
      { to: "/workflows", labelKey: "navigation.workflows", icon: Workflow },
      { to: "/automations", labelKey: "navigation.automations", icon: Repeat2 },
    ],
  },
  {
    id: "library",
    labelKey: "navigation.groups.library",
    items: [
      { to: "/radar", labelKey: "navigation.radar", icon: Radar },
      { to: "/feed", labelKey: "navigation.feed", icon: Newspaper },
      { to: "/learning", labelKey: "navigation.learning", icon: GraduationCap },
      { to: "/skills", labelKey: "navigation.skills", icon: Sparkles },
      { to: "/disk", labelKey: "navigation.disk", icon: HardDrive },
    ],
  },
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
        "relative flex h-[34px] shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand focus-visible:-outline-offset-2",
        active ? "text-brand" : "text-muted hover:bg-surface-2/70 hover:text-fg",
        collapsed && "h-9 w-9 justify-center self-center px-0",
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
          "lb-navigation fixed inset-y-3 left-3 z-50 min-h-0 shrink-0 flex-col overflow-visible px-2.5 py-3 lg:relative lg:inset-auto lg:z-20 lg:flex lg:rounded-3xl",
          mobileNavOpen ? "flex w-[244px]" : "hidden",
          desktopCollapsed ? "lg:w-[68px]" : "lg:w-[244px]",
        )}
      >
        <div
          className={cn(
            "mb-2 flex min-h-9 shrink-0 items-center gap-2 px-1",
            navCollapsed && "flex-col justify-center gap-2 px-0",
          )}
        >
          <WorkbenchAvatarButton avatar={avatar} />
          {navCollapsed ? null : (
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-[13.5px] font-semibold tracking-tight">AgentDesk</p>
              <p className="truncate text-[11px] text-subtle">{t("brand.description")}</p>
            </div>
          )}
          <div
            className={cn("flex shrink-0 items-center gap-0.5", navCollapsed && "flex-col gap-1")}
          >
            {allowCollapse ? (
              <Tooltip content={collapseLabel}>
                <button
                  type="button"
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-fg"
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
            {navCollapsed ? (
              <Tooltip content={t("navigation.search")}>
                <button
                  type="button"
                  onClick={onOpenSearch}
                  aria-label={t("navigation.search")}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-fg"
                >
                  <Search className="h-4 w-4" />
                </button>
              </Tooltip>
            ) : null}
          </div>
        </div>

        {!navCollapsed ? (
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label={t("navigation.search")}
            className="mx-1 mb-2.5 flex h-8 shrink-0 items-center gap-2 rounded-lg border border-border/80 bg-surface-2/65 px-2.5 text-xs text-muted transition-colors hover:border-border-strong hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-brand"
          >
            <Search className="h-3.5 w-3.5 shrink-0 text-subtle" />
            <span className="truncate">{t("navigation.search")}</span>
            <kbd className="ml-auto rounded border border-border/80 bg-surface px-1.5 py-0.5 font-mono text-[10px] text-subtle">
              ⌘K
            </kbd>
          </button>
        ) : null}

        <nav
          aria-label={t("navigation.label")}
          className="relative flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain py-1 [scrollbar-width:none]"
          onClick={onCloseMobile}
        >
          <GlassSelection selector="[aria-current=page]" />
          {navigationGroups.map((group, groupIndex) => (
            <div
              key={group.id}
              className={cn(
                "flex flex-col gap-0.5",
                groupIndex > 0 && (navCollapsed ? "mt-1.5 pt-1.5" : "mt-2.5"),
              )}
            >
              {groupIndex > 0 && navCollapsed ? (
                <div className="mx-2 mb-1 h-px bg-border/60" aria-hidden="true" />
              ) : null}
              {!navCollapsed ? (
                <span className="px-2.5 pb-1 text-[10.5px] font-medium tracking-wider text-subtle">
                  {t(group.labelKey)}
                </span>
              ) : null}
              {group.items.map((item) => (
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
            </div>
          ))}
        </nav>

        <div className="lb-navigation-footer relative mt-2 flex shrink-0 flex-col gap-1 border-t border-border/60 pt-2">
          <GlassSelection selector="[aria-current=page]" />
          {pendingConversationId ? (
            <Link
              to="/"
              search={{ c: pendingConversationId }}
              title={t("pending.openConversation")}
              aria-label={t("pending.openConversation")}
              className={cn(
                "mb-1 flex items-center gap-2 rounded-lg border border-brand/20 bg-brand/10 px-2.5 py-1.5 text-xs text-brand",
                navCollapsed && "justify-center px-0",
              )}
              onClick={onCloseMobile}
            >
              <MessageSquare className="h-3.5 w-3.5 shrink-0" />
              {navCollapsed ? null : <span className="truncate">{t("pending.conversation")}</span>}
            </Link>
          ) : pendingActions ? (
            <div
              className={cn(
                "mb-1 flex items-center gap-2 rounded-lg border border-warning/25 bg-warning/10 px-2.5 py-1.5 text-[12px] text-warning",
                navCollapsed && "justify-center px-0",
              )}
              title={pendingActionsLabel}
            >
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              {navCollapsed ? null : <span className="truncate">{pendingActionsLabel}</span>}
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
                "mt-0.5 flex h-7 items-center gap-2 px-2.5 text-[11px] text-subtle",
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
