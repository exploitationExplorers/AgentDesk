import { revealInlineNearest } from "./reveal-inline-nearest";
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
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
  "memory",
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
  const visibleViews = views.filter(
    (view) => canManageKnowledge || (view !== "knowledge" && view !== "memory"),
  );
  const navRef = useRef<HTMLElement>(null);
  const tabRefs = useRef<Partial<Record<TeamProjectView, HTMLButtonElement | null>>>({});

  useLayoutEffect(() => {
    const tab = tabRefs.current[selected];
    const navigation = navRef.current;
    if (focused || !tab || !navigation) return;
    // Adjust only the tab strip scrollLeft so the page or partially edited content below never moves.
    const reveal = () => revealInlineNearest(navigation, tab);
    reveal();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reveal);
    observer.observe(navigation);
    return () => observer.disconnect();
  }, [focused, selected, canManageKnowledge]);

  const focusTab = (index: number) => {
    const view = visibleViews[index];
    if (!view) return;
    const target = tabRefs.current[view];
    if (!target) return;
    target.focus({ preventScroll: true });
    if (!focused && navRef.current) {
      revealInlineNearest(navRef.current, target);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const count = visibleViews.length;
    if (!count) return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      focusTab((index + 1) % count);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      focusTab((index - 1 + count) % count);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusTab(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusTab(count - 1);
    }
  };

  return (
    <nav
      ref={navRef}
      className={
        focused
          ? "flex shrink-0 flex-wrap items-center justify-center gap-1 border-b border-white/10 bg-[#101119] p-2 text-xs text-slate-400"
          : "team-tabs flex min-w-0 max-w-full shrink-0 flex-nowrap! items-center justify-start! overflow-x-auto overflow-y-hidden whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&_button]:shrink-0"
      }
      aria-label={t("page.projectViews")}
    >
      {switcher && <span className="hidden flex-1 xl:block" />}
      {visibleViews.map((view, index) => (
        <button
          type="button"
          className={
            focused
              ? "shrink-0 whitespace-nowrap rounded-lg px-3 py-2 hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-violet-300 aria-pressed:bg-violet-200/15 aria-pressed:text-violet-100"
              : "shrink-0 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-brand"
          }
          ref={(element) => {
            tabRefs.current[view] = element;
          }}
          key={view}
          aria-pressed={selected === view}
          onClick={() => onSelect(view)}
          onFocus={(event) => {
            if (!focused && navRef.current) {
              revealInlineNearest(navRef.current, event.currentTarget);
            }
          }}
          onKeyDown={(event) => handleKeyDown(event, index)}
        >
          {t(`page.tabs.${view}`)}
        </button>
      ))}
      {switcher && (
        <div className="flex shrink-0 items-center justify-end xl:flex-1">{switcher}</div>
      )}
    </nav>
  );
}
