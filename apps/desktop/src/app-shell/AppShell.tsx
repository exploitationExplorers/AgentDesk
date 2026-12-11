import { useQuery } from "@tanstack/react-query";
import { Outlet, useRouterState } from "@tanstack/react-router";
import { Menu } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  LiquidBackdrop,
  TooltipProvider,
  crossfadeVariants,
  motion,
  useReducedMotion,
} from "@agentdesk/ui";
import { AppMark, useAppAvatar } from "../components/AppMark";
import { ApprovalToasts } from "./notifications/ApprovalToasts";
import { CommandPalette } from "./command-palette/CommandPalette";
import { ThemeToggle } from "../components/ThemeToggle";
import { Toasts } from "./notifications/Toasts";
import { pendingApprovalsQuery } from "../features/approvals/approval-queries";
import { LowDiskDialog } from "../features/disk/LowDiskDialog";
import { useGlobalEvents } from "../hooks/useGlobalEvents";
import { api } from "../lib/api";
import { applyAccent, applyGlassBlur, applyTheme, useUi } from "../stores/ui";
import { WorkbenchSidebar } from "./WorkbenchSidebar";

const ROUTE_TITLE_KEY = {
  dashboard: "navigation.home",
  inbox: "navigation.inbox",
  collaboration: "navigation.collaboration",
  team: "navigation.collaboration",
  home: "navigation.bot",
  code: "navigation.code",
  "session-hub": "navigation.sessions",
  projects: "navigation.projects",
  deploy: "navigation.deploy",
  workflows: "navigation.workflows",
  automations: "navigation.automations",
  feed: "navigation.feed",
  learning: "navigation.learning",
  skills: "navigation.skills",
  disk: "navigation.disk",
  settings: "navigation.settings",
} as const;

type RouteSectionKey = keyof typeof ROUTE_TITLE_KEY;

function isRouteSectionKey(value: string): value is RouteSectionKey {
  return value in ROUTE_TITLE_KEY;
}

export function AppShell() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // Standalone team-host builds render /team without local workbench chrome.
  if (pathname === "/team" && import.meta.env.VITE_AGENTDESK_MODE === "team") return <Outlet />;
  return <WorkbenchShell pathname={pathname} />;
}

function WorkbenchShell({ pathname }: { pathname: string }) {
  useGlobalEvents();
  const { t, i18n } = useTranslation("workbench");
  const reduced = useReducedMotion();
  const {
    theme,
    accent,
    glassBlur,
    sidebarCollapsed: collapsed,
    toggleSidebar,
    setPaletteOpen,
  } = useUi();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const routeSection = pathname.split("/")[1] || "home";
  const health = useQuery({
    queryKey: ["health"],
    queryFn: api.health,
    refetchInterval: 30_000,
    retry: true,
  });
  const approvals = useQuery({
    ...pendingApprovalsQuery,
    refetchInterval: 15_000,
  });
  const pendingActions =
    approvals.data?.filter((approval) => approval.kind !== "question").length ?? 0;
  const pendingConversation = approvals.data?.find((approval) => approval.conversationId);
  const disk = useQuery({
    queryKey: ["disk-status"],
    queryFn: api.diskStatus,
    refetchInterval: 60_000,
    retry: false,
  });
  const avatar = useAppAvatar();
  useEffect(() => {
    applyTheme(theme);
    if (theme !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => applyTheme("system");
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [theme]);
  useEffect(() => {
    applyAccent(accent);
  }, [accent]);
  useEffect(() => {
    applyGlassBlur(glassBlur);
  }, [glassBlur]);
  useEffect(() => setMobileNavOpen(false), [routeSection]);

  if (routeSection === "welcome") {
    return (
      <TooltipProvider>
        <div className="h-full min-h-0 min-w-0">
          <Outlet />
        </div>
        <LowDiskDialog status={disk.data} />
        <CommandPalette />
        <Toasts />
        <ApprovalToasts />
      </TooltipProvider>
    );
  }

  return (
    <TooltipProvider>
      <LiquidBackdrop />
      <div className="lb-app relative z-10 flex h-full min-w-0 flex-col lg:flex-row lg:gap-3 lg:p-3">
        <div
          lang={i18n.resolvedLanguage}
          className="lb-glass flex h-12 shrink-0 items-center justify-between gap-2 border-b px-3 lg:hidden"
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label={t("navigation.open")}
              title={t("navigation.label")}
              onClick={() => setMobileNavOpen(true)}
              className="rounded-md p-2 text-muted hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand"
            >
              <Menu className="h-4 w-4" />
            </button>
            <AppMark src={avatar} className="h-6 w-6" />
            <span className="text-sm font-semibold">AgentDesk</span>
          </div>
          <ThemeToggle />
        </div>
        {mobileNavOpen ? (
          <button
            type="button"
            lang={i18n.resolvedLanguage}
            aria-label={t("navigation.close")}
            onClick={() => setMobileNavOpen(false)}
            className="fixed inset-0 z-40 bg-fg/20 lg:hidden"
          />
        ) : null}
        <WorkbenchSidebar
          pathname={pathname}
          avatar={avatar}
          desktopCollapsed={collapsed}
          mobileNavOpen={mobileNavOpen}
          allowCollapse
          lowDisk={disk.data?.low === true}
          pendingActions={pendingActions}
          pendingConversationId={pendingConversation?.conversationId}
          health={health.data}
          healthUnavailable={health.isError}
          onToggleSidebar={toggleSidebar}
          onOpenSearch={() => setPaletteOpen(true)}
          onCloseMobile={() => setMobileNavOpen(false)}
        />

        <div className="lb-glass relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden lg:rounded-3xl">
          <header
            lang={i18n.resolvedLanguage}
            className="hidden h-[54px] shrink-0 items-center justify-between gap-3 border-b border-border/80 bg-gradient-to-b from-white/10 to-transparent px-5 dark:from-white/[0.03] lg:flex"
          >
            <div className="flex min-w-0 items-baseline gap-2.5">
              <span className="truncate text-[15px] font-semibold tracking-tight text-fg">
                {isRouteSectionKey(routeSection) ? t(ROUTE_TITLE_KEY[routeSection]) : "AgentDesk"}
              </span>
              <span className="truncate text-[12px] text-subtle">{t("brand.description")}</span>
            </div>
            <div className="flex items-center gap-2.5">
              {health.data ? (
                <div className="hidden h-[34px] items-center gap-2 rounded-full border border-border bg-surface/75 px-3 text-[11.5px] text-muted shadow-[inset_0_1px_0_rgba(255,255,255,0.55)] backdrop-blur-xl dark:bg-white/[0.07] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] xl:inline-flex">
                  <span className="h-1.5 w-1.5 rounded-full bg-success" />
                  <span className="font-mono text-[11px] font-semibold text-fg">
                    v{health.data.version}
                  </span>
                  <div className="h-1.5 w-12 overflow-hidden rounded-full bg-surface-2">
                    <div
                      className="h-full rounded-full bg-brand transition-all duration-500"
                      style={{
                        width: `${Math.min(100, Math.max(20, health.data.providers * 25))}%`,
                      }}
                    />
                  </div>
                  <span>{t("health.ready", { count: health.data.providers })}</span>
                </div>
              ) : null}
              <ThemeToggle />
            </div>
          </header>
          <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
            {/* Keep the outlet mounted while the router commits its next match. */}
            <motion.div
              variants={reduced ? undefined : crossfadeVariants}
              initial="hidden"
              animate="visible"
              className="absolute inset-0 h-full w-full"
            >
              <Outlet />
            </motion.div>
          </main>
        </div>
      </div>
      <LowDiskDialog status={disk.data} />
      <CommandPalette />
      <Toasts />
      <ApprovalToasts />
    </TooltipProvider>
  );
}
