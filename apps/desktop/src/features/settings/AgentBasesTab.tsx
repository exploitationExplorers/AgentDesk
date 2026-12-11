import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AgentCatalogResponse } from "@agentdesk/shared";
import { Badge, Button, LiquidCard, Spinner, cn } from "@agentdesk/ui";
import { Check, Cloud, Laptop, RefreshCw, Terminal } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentBaseIcon } from "../../components/AgentBaseIcon";
import { http } from "../../lib/http";

type RuntimeLocation = "local" | "wsl" | "ssh";
const RUNTIME_KEY = "agentdesk.runtime.location";

const RUNTIME_OPTIONS: readonly {
  id: RuntimeLocation;
  labelKey: "runtimeLocal" | "runtimeWsl" | "runtimeSsh";
  descKey: "runtimeLocalDesc" | "runtimeWslDesc" | "runtimeSshDesc";
  icon: typeof Laptop;
}[] = [
  { id: "local", labelKey: "runtimeLocal", descKey: "runtimeLocalDesc", icon: Laptop },
  { id: "wsl", labelKey: "runtimeWsl", descKey: "runtimeWslDesc", icon: Terminal },
  { id: "ssh", labelKey: "runtimeSsh", descKey: "runtimeSshDesc", icon: Cloud },
];

function readRuntimeLocation(): RuntimeLocation {
  try {
    const raw = localStorage.getItem(RUNTIME_KEY);
    if (raw === "local" || raw === "wsl" || raw === "ssh") return raw;
  } catch {
    // ignore storage errors
  }
  return "local";
}

export function AgentBasesTab() {
  const { t } = useTranslation("settings");
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<"all" | "installed">("all");
  const [runtime, setRuntime] = useState<RuntimeLocation>(() => readRuntimeLocation());

  const catalog = useQuery({
    queryKey: ["agents", "catalog"],
    queryFn: () => http.get<AgentCatalogResponse>("/agents/catalog"),
    staleTime: 30_000,
  });

  const rescan = useMutation({
    mutationFn: () => http.post<AgentCatalogResponse>("/agents/catalog/refresh"),
    onSuccess: (next) => queryClient.setQueryData(["agents", "catalog"], next),
  });

  const agents = catalog.data?.agents ?? [];
  const visible = filter === "installed" ? agents.filter((a) => a.installed) : agents;

  function chooseRuntime(next: RuntimeLocation) {
    setRuntime(next);
    try {
      localStorage.setItem(RUNTIME_KEY, next);
    } catch {
      // ignore storage errors
    }
  }

  return (
    <div className="grid gap-5">
      {/* 20-Agent Base Auto-Discovery Matrix */}
      <LiquidCard className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-[15px] font-semibold text-fg">{t("section.agentBases.title")}</h3>
              <Badge tone="success">
                {t("section.agentBases.installedBadge", {
                  installed: catalog.data?.installedCount ?? 0,
                  total: catalog.data?.totalCount ?? 20,
                })}
              </Badge>
            </div>
            <p className="mt-1 text-[12px] text-muted">{t("section.agentBases.subtitle")}</p>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-full border border-border bg-surface-2/70 p-0.5 text-[12px]">
              <button
                type="button"
                onClick={() => setFilter("all")}
                className={cn(
                  "rounded-full px-3 py-1 font-medium transition-colors",
                  filter === "all" ? "bg-surface text-fg shadow-xs" : "text-muted hover:text-fg",
                )}
              >
                {t("section.agentBases.filterAll")}
              </button>
              <button
                type="button"
                onClick={() => setFilter("installed")}
                className={cn(
                  "rounded-full px-3 py-1 font-medium transition-colors",
                  filter === "installed"
                    ? "bg-surface text-fg shadow-xs"
                    : "text-muted hover:text-fg",
                )}
              >
                {t("section.agentBases.filterInstalled", {
                  count: catalog.data?.installedCount ?? 0,
                })}
              </button>
            </div>
            <Button
              size="sm"
              variant="secondary"
              loading={rescan.isPending}
              onClick={() => rescan.mutate()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {t("section.agentBases.rescan")}
            </Button>
          </div>
        </div>

        {catalog.isLoading ? (
          <div className="grid place-items-center py-10">
            <Spinner />
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {visible.map((agent) => (
              <div
                key={agent.id}
                title={
                  agent.binaryPath
                    ? t("section.agentBases.detectedPath", { path: agent.binaryPath })
                    : t("section.agentBases.notFoundPath")
                }
                className={cn(
                  "rounded-2xl border p-3 transition-all",
                  agent.installed
                    ? "border-success/40 bg-surface/90 shadow-xs"
                    : "border-border/75 bg-surface-2/45 opacity-75 hover:opacity-100",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border bg-surface/95"
                    style={{
                      borderColor: `color-mix(in srgb, ${agent.brandColor} 32%, transparent)`,
                    }}
                  >
                    <AgentBaseIcon id={agent.id} size={20} />
                  </span>
                  <Badge
                    tone={agent.installed ? "success" : "neutral"}
                    className="px-2 py-0 text-[10px]"
                  >
                    {agent.installed
                      ? t("section.agentBases.ready")
                      : t("section.agentBases.notInstalled")}
                  </Badge>
                </div>
                <div className="mt-2.5 truncate text-[13px] font-semibold text-fg">
                  {agent.name}
                </div>
                <div className="mt-0.5 truncate font-mono text-[10.5px] text-subtle">
                  {agent.permissionModes.join(" · ")}
                </div>
                <div className="mt-1.5 text-[10.5px] text-muted">
                  {t("section.agentBases.capabilities", { vendor: agent.vendor })}
                </div>
              </div>
            ))}
          </div>
        )}
      </LiquidCard>

      {/* Runtime Location (Local / WSL2 / Remote Linux SSH) */}
      <LiquidCard className="p-5">
        <h3 className="text-[14.5px] font-semibold text-fg">
          {t("section.agentBases.runtimeTitle")}
        </h3>
        <p className="mt-1 text-[12px] text-muted">{t("section.agentBases.runtimeSubtitle")}</p>
        <div className="mt-3.5 grid grid-cols-1 gap-2.5 md:grid-cols-3">
          {RUNTIME_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = runtime === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => chooseRuntime(opt.id)}
                className={cn(
                  "rounded-2xl border p-3.5 text-left transition-all",
                  active
                    ? "border-brand bg-brand/10 shadow-xs"
                    : "border-border bg-surface-2/50 hover:border-border",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-fg">
                    <Icon className="h-4 w-4 text-brand" />
                    {t(`section.agentBases.${opt.labelKey}`)}
                  </span>
                  {active ? <Check className="h-4 w-4 text-brand" /> : null}
                </div>
                <p className="mt-1.5 text-[11.5px] leading-5 text-muted">
                  {t(`section.agentBases.${opt.descKey}`)}
                </p>
              </button>
            );
          })}
        </div>
      </LiquidCard>
    </div>
  );
}
