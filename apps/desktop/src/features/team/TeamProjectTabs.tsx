import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
const views = [
  "chat",
  "command",
  "atlas",
  "access",
  "map",
  "tasks",
  "operations",
  "automations",
  "imports",
  "members",
  "knowledge",
] as const;
export type TeamProjectView = (typeof views)[number];
export function TeamProjectTabs({
  switcher,
  focused,
  canManageKnowledge,
  selected,
  onSelect,
}: {
  switcher: ReactNode;
  focused: boolean;
  canManageKnowledge: boolean;
  selected: TeamProjectView;
  onSelect: (view: TeamProjectView) => void;
}) {
  const { t } = useTranslation("team");
  return (
    <nav
      className={
        focused
          ? "flex shrink-0 flex-wrap items-center justify-center gap-1 border-b border-white/10 bg-[#101119] p-2 text-xs text-slate-400"
          : "team-tabs flex-wrap"
      }
      aria-label={t("page.projectViews")}
    >
      {switcher && <span className="hidden flex-1 xl:block" />}
      {views
        .filter((view) => view !== "knowledge" || canManageKnowledge)
        .map((view) => (
          <button
            className={
              focused
                ? "rounded-lg px-3 py-2 hover:bg-white/5 aria-pressed:bg-violet-200/15 aria-pressed:text-violet-100"
                : ""
            }
            key={view}
            aria-pressed={selected === view}
            onClick={() => onSelect(view)}
          >
            {t(`page.tabs.${view}`)}
          </button>
        ))}
      {switcher && <div className="flex justify-end xl:flex-1">{switcher}</div>}
    </nav>
  );
}
