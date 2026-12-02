import { useQuery } from "@tanstack/react-query";
import { Outlet, useRouterState } from "@tanstack/react-router";
import { Menu } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { TooltipProvider, crossfadeVariants, motion, useReducedMotion } from "@agentdesk/ui";
import { AppMark, useAppAvatar } from "../components/AppMark";
import { ApprovalToasts } from "./notifications/ApprovalToasts";
import { CommandPalette } from "./command-palette/CommandPalette";
import { ThemeToggle } from "../components/ThemeToggle";
import { Toasts } from "./notifications/Toasts";
import { pendingApprovalsQuery } from "../features/approvals/approval-queries";
import { LowDiskDialog } from "../features/disk/LowDiskDialog";
import { useGlobalEvents } from "../hooks/useGlobalEvents";
import { api } from "../lib/api";
import { applyTheme, useUi } from "../stores/ui";
import { WorkbenchSidebar } from "./WorkbenchSidebar";

export function AppShell() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // The standalone team route does not subscribe to local workbench services.
  if (pathname === "/team") return <Outlet />;
  return <WorkbenchShell pathname={pathname} />;
}

function WorkbenchShell({ pathname }: { pathname: string }) {
  useGlobalEvents();
  const { t, i18n } = useTranslation("workbench");
  const reduced = useReducedMotion();
  const { theme, sidebarCollapsed: collapsed, toggleSidebar, setPaletteOpen } = useUi();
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
  useEffect(() => setMobileNavOpen(false), [routeSection]);

  if (routeSection === "welcome" || routeSection === "collaboration") {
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
      <div className="lb-app relative flex h-full min-w-0 flex-col lg:flex-row lg:gap-3 lg:p-3">
        {routeSection !== "session-hub" && (
          <div
            lang={i18n.resolvedLanguage}
            className="pointer-events-none absolute right-3 top-0 z-40 lg:right-5 lg:top-4"
          >
            <ThemeToggle />
          </div>
        )}
        <div
          lang={i18n.resolvedLanguage}
          className="lb-glass flex h-12 shrink-0 items-center gap-2 border-b px-3 lg:hidden"
        >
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
          desktopCollapsed={collapsed || routeSection === "home"}
          mobileNavOpen={mobileNavOpen}
          allowCollapse={routeSection !== "home"}
          lowDisk={disk.data?.low === true}
          pendingActions={pendingActions}
          pendingConversationId={pendingConversation?.conversationId}
          health={health.data}
          healthUnavailable={health.isError}
          onToggleSidebar={toggleSidebar}
          onOpenSearch={() => setPaletteOpen(true)}
          onCloseMobile={() => setMobileNavOpen(false)}
        />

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
      <LowDiskDialog status={disk.data} />
      <CommandPalette />
      <Toasts />
      <ApprovalToasts />
    </TooltipProvider>
  );
}
