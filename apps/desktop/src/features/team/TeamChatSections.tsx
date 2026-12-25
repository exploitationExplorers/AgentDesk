import { Button, GlassSelection } from "@agentdesk/ui";
import { ArrowDown, Plus, MessagesSquare, BookOpen, ListChecks } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isTeamHost } from "./team-api";
const sections = [
  ["chat", "messages", MessagesSquare],
  ["knowledge", "knowledge", BookOpen],
  ["tasks", "tasks", ListChecks],
] as const;
type Section = (typeof sections)[number][0];
export function ChatSections({
  active,
  knowledge,
  navigate,
  connect,
  busy,
}: {
  active: Section;
  knowledge: boolean;
  navigate: (tab: Section) => void;
  connect: () => void;
  busy: boolean;
}) {
  const { t } = useTranslation("team");
  return (
    <nav aria-label={t("connect.sections")} className="studio-sections flex items-center">
      <div className="studio-tabs">
        <GlassSelection selector='[aria-current="page"]' />
        {sections
          .filter(([id]) => id !== "knowledge" || knowledge)
          .map(([id, key, Icon]) => (
            <button
              type="button"
              key={id}
              aria-current={active === id ? "page" : undefined}
              aria-label={
                isTeamHost() && id !== "chat" ? t(`connect.${key}`) : t(`page.tabs.${id}`)
              }
              onClick={() => {
                if (active !== id) navigate(id);
              }}
            >
              <Icon size={17} />
              {t(`connect.${key}`)}
            </button>
          ))}
      </div>
      <Button
        variant="primary"
        className="studio-connect"
        disabled={busy}
        aria-label={t(isTeamHost() ? "connect.add" : "page.connectAgent")}
        onClick={connect}
      >
        <Plus size={16} />
        {t("connect.add")}
      </Button>
    </nav>
  );
}
export function JumpToLatest({ count, jump }: { count: number; jump: () => void }) {
  const { t } = useTranslation("team");
  return count > 0 ? (
    <div className="relative z-10 h-0 shrink-0" aria-live="polite">
      <button
        type="button"
        className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-brand px-3 py-2 text-xs font-medium text-white shadow-lg"
        onClick={jump}
      >
        <ArrowDown size={15} />
        {t("connect.latest", { count })}
      </button>
    </div>
  ) : null;
}
