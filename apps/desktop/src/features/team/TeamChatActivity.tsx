import type { ReactNode } from "react";
import { Activity, ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";

interface TeamChatActivityProps {
  count: number;
  latest: string;
  children: ReactNode;
}

export function TeamChatActivity({ count, latest, children }: TeamChatActivityProps) {
  const { t } = useTranslation("team");

  return (
    <details
      data-testid="team-chat-activity"
      className="group/activity mb-2.5 w-full min-w-0 shrink-0 rounded-2xl border border-border/70 bg-surface-2/65 text-fg shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_1px_2px_rgba(0,0,0,0.04)] backdrop-blur-md motion-safe:transition-colors open:bg-surface-2/80 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_3px_rgba(0,0,0,0.2)]"
    >
      <summary className="flex min-h-10 w-full min-w-0 cursor-pointer list-none items-center gap-2 rounded-2xl px-3 py-1.5 text-xs text-muted select-none motion-safe:transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/50 sm:min-h-8 [&::-webkit-details-marker]:hidden">
        <Activity className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden="true" />
        <span className="shrink-0 whitespace-nowrap font-medium text-fg">
          {t("chat.activity.count", { count })}
        </span>
        <span className="shrink-0 text-muted/60" aria-hidden="true">
          ·
        </span>
        <span className="min-w-0 flex-1 truncate text-muted" title={latest}>
          {latest}
        </span>
        <ChevronDown
          className="h-3.5 w-3.5 shrink-0 text-muted motion-safe:transition-transform motion-safe:duration-200 group-open/activity:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="flex flex-col gap-2 border-t border-border/60 px-3 py-2.5 text-xs text-fg">
        {children}
      </div>
    </details>
  );
}
