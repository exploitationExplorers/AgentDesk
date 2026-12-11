import { useNavigate } from "@tanstack/react-router";
import {
  Bot,
  Brain,
  Cpu,
  FlaskConical,
  GitBranch,
  HardDrive,
  KeyRound,
  Search,
  SlidersHorizontal,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { Suspense, lazy, useEffect, useState, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import {
  LiquidCard,
  PageSurface,
  Spinner,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@agentdesk/ui";
import { settingsRoute } from "../../router";
import "./settings.css";

interface SettingsSection {
  value:
    | "providers"
    | "agents"
    | "bindings"
    | "git"
    | "reach"
    | "general"
    | "storage"
    | "skills"
    | "memory"
    | "evolution";
  icon: LucideIcon;
  badgeBg: string;
  component: ComponentType;
}

// Code-split every settings tab so switching/initial load never evaluates unused subtrees.
const SECTIONS: readonly SettingsSection[] = [
  {
    value: "providers",
    icon: KeyRound,
    badgeBg: "linear-gradient(135deg, #007AFF, #38BDF8)",
    component: lazy(() =>
      import("./providers/ProvidersTab").then((m) => ({ default: m.ProvidersTab })),
    ),
  },
  {
    value: "agents",
    icon: Cpu,
    badgeBg: "linear-gradient(135deg, #10B981, #0EA5E9)",
    component: lazy(() => import("./AgentBasesTab").then((m) => ({ default: m.AgentBasesTab }))),
  },
  {
    value: "bindings",
    icon: Bot,
    badgeBg: "linear-gradient(135deg, #8B5CF6, #A855F7)",
    component: lazy(() =>
      import("./bindings/BindingsTab").then((m) => ({ default: m.BindingsTab })),
    ),
  },
  {
    value: "git",
    icon: GitBranch,
    badgeBg: "linear-gradient(135deg, #10B981, #34D399)",
    component: lazy(() => import("./GitAccountsTab").then((m) => ({ default: m.GitAccountsTab }))),
  },
  {
    value: "reach",
    icon: Search,
    badgeBg: "linear-gradient(135deg, #0EA5E9, #22D3EE)",
    component: lazy(() => import("./reach/ReachTab").then((m) => ({ default: m.ReachTab }))),
  },
  {
    value: "general",
    icon: SlidersHorizontal,
    badgeBg: "linear-gradient(135deg, #6366F1, #818CF8)",
    component: lazy(() => import("./general/GeneralTab").then((m) => ({ default: m.GeneralTab }))),
  },
  {
    value: "storage",
    icon: HardDrive,
    badgeBg: "linear-gradient(135deg, #F59E0B, #FBBF24)",
    component: lazy(() => import("./storage/StorageTab").then((m) => ({ default: m.StorageTab }))),
  },
  {
    value: "skills",
    icon: Sparkles,
    badgeBg: "linear-gradient(135deg, #EC4899, #F472B6)",
    component: lazy(() => import("./SkillsTab").then((m) => ({ default: m.SkillsTab }))),
  },
  {
    value: "memory",
    icon: Brain,
    badgeBg: "linear-gradient(135deg, #7C3AED, #C084FC)",
    component: lazy(() => import("./memory/MemoryTab").then((m) => ({ default: m.MemoryTab }))),
  },
  {
    value: "evolution",
    icon: FlaskConical,
    badgeBg: "linear-gradient(135deg, #14B8A6, #2DD4BF)",
    component: lazy(() =>
      import("./evolution/EvolutionTab").then((m) => ({ default: m.EvolutionTab })),
    ),
  },
];

export function SettingsPage() {
  const { t, i18n } = useTranslation("settings");
  const { tab = "providers" } = settingsRoute.useSearch();
  const navigate = useNavigate();
  const selected = SECTIONS.find((section) => section.value === tab) ?? SECTIONS[0]!;
  const [narrow, setNarrow] = useState(() => window.matchMedia("(width < 48rem)").matches);

  useEffect(() => {
    const media = window.matchMedia("(width < 48rem)");
    const update = () => setNarrow(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  return (
    <PageSurface>
      <div lang={i18n.resolvedLanguage}>
        <Tabs
          value={selected.value}
          onValueChange={(nextTab) => void navigate({ to: "/settings", search: { tab: nextTab } })}
          className="ad-settings-layout"
          orientation={narrow ? "horizontal" : "vertical"}
          activationMode="manual"
        >
          <TabsList
            className="ad-settings-rail flex w-full min-w-0 gap-1 md:flex-col"
            aria-label={t("categories")}
          >
            {SECTIONS.map(({ value, icon: Icon, badgeBg }) => (
              <TabsTrigger key={value} value={value} className="ad-settings-tab m-0">
                <span
                  className="ad-settings-icon"
                  style={{ background: badgeBg }}
                  aria-hidden="true"
                >
                  <Icon className="h-3.5 w-3.5" strokeWidth={2.1} />
                </span>
                <span className="truncate">{t(`section.${value}.label`)}</span>
              </TabsTrigger>
            ))}
          </TabsList>

          <div className="min-w-0">
            {SECTIONS.map(({ value, icon: Icon, badgeBg, component: Content }) => (
              <TabsContent key={value} value={value} className="ad-settings-panel pt-0">
                <LiquidCard className="mb-5 flex items-center gap-3.5 px-5 py-4">
                  <span
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-white shadow-md"
                    style={{ background: badgeBg }}
                    aria-hidden="true"
                  >
                    <Icon className="h-5 w-5" strokeWidth={2} />
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-[16px] font-semibold tracking-tight">
                      {t(`section.${value}.label`)}
                    </h2>
                    <p className="mt-0.5 text-[12.5px] leading-5 text-muted">
                      {t(`section.${value}.description`)}
                    </p>
                  </div>
                </LiquidCard>
                <Suspense
                  fallback={
                    <div className="flex items-center justify-center py-12">
                      <Spinner />
                    </div>
                  }
                >
                  <Content />
                </Suspense>
              </TabsContent>
            ))}
          </div>
        </Tabs>
      </div>
    </PageSurface>
  );
}
