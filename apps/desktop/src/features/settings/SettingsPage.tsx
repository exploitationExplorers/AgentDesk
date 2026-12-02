import { useNavigate } from "@tanstack/react-router";
import {
  Brain,
  Bot,
  GitBranch,
  HardDrive,
  FlaskConical,
  KeyRound,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader, PageSurface, Tabs, TabsContent, TabsList, TabsTrigger } from "@agentdesk/ui";
import { settingsRoute } from "../../router";
import { BindingsTab } from "./bindings/BindingsTab";
import { GeneralTab } from "./general/GeneralTab";
import { StorageTab } from "./storage/StorageTab";
import { GitAccountsTab } from "./GitAccountsTab";
import { MemoryTab } from "./memory/MemoryTab";
import { EvolutionTab } from "./evolution/EvolutionTab";
import { ProvidersTab } from "./providers/ProvidersTab";
import { ReachTab } from "./reach/ReachTab";
import { SkillsTab } from "./SkillsTab";

const SECTIONS = [
  {
    value: "providers",
    icon: KeyRound,
    component: ProvidersTab,
  },
  {
    value: "bindings",
    icon: Bot,
    component: BindingsTab,
  },
  {
    value: "git",
    icon: GitBranch,
    component: GitAccountsTab,
  },
  {
    value: "reach",
    icon: Search,
    component: ReachTab,
  },
  {
    value: "general",
    icon: SlidersHorizontal,
    component: GeneralTab,
  },
  {
    value: "storage",
    icon: HardDrive,
    component: StorageTab,
  },
  {
    value: "skills",
    icon: Sparkles,
    component: SkillsTab,
  },
  {
    value: "memory",
    icon: Brain,
    component: MemoryTab,
  },
  {
    value: "evolution",
    icon: FlaskConical,
    component: EvolutionTab,
  },
] as const;

export function SettingsPage() {
  const { t, i18n } = useTranslation("settings");
  const { tab = "providers" } = settingsRoute.useSearch();
  const navigate = useNavigate();
  const selected = SECTIONS.find((section) => section.value === tab) ?? SECTIONS[0];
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
        <PageHeader
          icon={<Settings className="size-5" />}
          title={t("title")}
          description={t("description")}
        />
        <Tabs
          value={selected.value}
          onValueChange={(tab) => void navigate({ to: "/settings", search: { tab } })}
          className="grid min-w-0 grid-cols-1 items-start gap-6 md:grid-cols-[190px_minmax(0,1fr)] md:gap-9"
          orientation={narrow ? "horizontal" : "vertical"}
          activationMode="manual"
        >
          <TabsList
            className="flex w-full min-w-0 gap-1 rounded-[18px] p-1.5 md:flex-col"
            aria-label={t("categories")}
          >
            {SECTIONS.map(({ value, icon: Icon }) => (
              <TabsTrigger
                key={value}
                value={value}
                className="m-0 flex items-center gap-2 px-3 py-2.5 text-left data-[state=active]:text-brand md:gap-3 md:py-3 md:whitespace-normal"
              >
                <Icon className="size-4 shrink-0" />
                <span>{t(`section.${value}.label`)}</span>
              </TabsTrigger>
            ))}
          </TabsList>
          <div className="min-w-0">
            {SECTIONS.map(({ value, component: Content }) => (
              <TabsContent key={value} value={value} className="ad-tab-content pt-0">
                <div className="mb-6 border-b border-border/60 pb-5">
                  <h2 className="text-lg font-semibold tracking-tight">
                    {t(`section.${value}.label`)}
                  </h2>
                  <p className="mt-1.5 text-xs leading-6 text-muted">
                    {t(`section.${value}.description`)}
                  </p>
                </div>
                <Content />
              </TabsContent>
            ))}
          </div>
        </Tabs>
      </div>
    </PageSurface>
  );
}
