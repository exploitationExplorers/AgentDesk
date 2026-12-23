import { useLayoutEffect, useRef, type ReactNode } from "react";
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
  const currentTab = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const tab = currentTab.current;
    const navigation = tab?.parentElement;
    if (focused || !tab || !navigation) return;
    // Resize only the tab strip, without moving a partially edited review below it.
    const reveal = () => {
      if (navigation.scrollWidth <= navigation.clientWidth) return;
      const bounds = navigation.getBoundingClientRect();
      const item = tab.getBoundingClientRect();
      if (item.left < bounds.left || item.right > bounds.right)
        navigation.scrollLeft += item.left - bounds.left + (item.width - bounds.width) / 2;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(navigation);
    return () => observer.disconnect();
  }, [focused, selected]);
  return (
    <nav
      className={
        focused
          ? "flex shrink-0 flex-wrap items-center justify-center gap-1 border-b border-white/10 bg-[#101119] p-2 text-xs text-slate-400"
          : "team-tabs flex-wrap max-sm:flex-nowrap! max-sm:justify-start! max-sm:overflow-x-auto max-sm:whitespace-nowrap max-sm:[&_button]:shrink-0"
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
            ref={selected === view ? currentTab : undefined}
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
