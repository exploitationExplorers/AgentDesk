import { useState } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  CornerUpLeft,
  Scale,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TeamMessage } from "@agentdesk/shared";
import { Markdown } from "../../components/Markdown";
import { TeamAgentIcon } from "./command/TeamAgentIcon";
import type { TeamMessageAction } from "./TeamChatMessageItem";
import { TeamDiffReceipt } from "./TeamDiffReceipt";
import { resolveAgentExecutor, type TeamChatGraph } from "./team-chat-graph";

interface TeamChatCompareCardProps {
  replies: readonly TeamMessage[];
  graph: TeamChatGraph;
  systemLabel: string;
  owner: boolean;
  onJumpToMessage: (messageId: string) => void;
  onQuoteReply: (messageId: string) => void;
  onMessageAction: (action: TeamMessageAction, messageId: string) => void;
}

export function TeamChatCompareCard({
  replies,
  graph,
  systemLabel,
  owner,
  onJumpToMessage,
  onQuoteReply,
  onMessageAction,
}: TeamChatCompareCardProps) {
  const { t } = useTranslation("team");
  const [open, setOpen] = useState(false);

  if (replies.length < 2) return null;

  return (
    <div className="mt-2 w-full max-w-full">
      <button
        type="button"
        aria-expanded={open}
        data-testid="team-chat-compare-toggle"
        onClick={() => setOpen((current) => !current)}
        className="inline-flex items-center gap-1.5 rounded-full border border-violet-500/30 bg-violet-500/10 px-3 py-1 text-xs font-medium text-violet-700 hover:border-violet-500/50 hover:bg-violet-500/15 focus-visible:outline-2 focus-visible:outline-brand dark:text-violet-300 motion-safe:transition-colors"
      >
        <Scale size={12} aria-hidden="true" className="shrink-0" />
        <span>{t("chat.compare.toggle", { count: replies.length })}</span>
        {open ? (
          <ChevronUp size={12} aria-hidden="true" className="shrink-0" />
        ) : (
          <ChevronDown size={12} aria-hidden="true" className="shrink-0" />
        )}
      </button>

      {open ? (
        <section
          aria-label={t("chat.compare.ariaLabel")}
          data-testid="team-chat-compare-panel"
          className="mt-2 grid w-full min-w-0 grid-cols-1 gap-2.5 lg:grid-cols-2"
        >
          {replies.map((reply) => {
            const author = graph.membersById.get(reply.authorId);
            const executor = resolveAgentExecutor(reply, graph.membersById, graph.connectionsById);
            const label = executor ?? author?.name ?? systemLabel;
            return (
              <div
                key={reply.id}
                className="flex min-w-0 flex-col justify-between gap-2.5 rounded-2xl border border-border bg-surface p-3 text-xs shadow-2xs"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <TeamAgentIcon executor={label} fallback={author?.name} size={15} />
                      <strong className="truncate text-fg">{label}</strong>
                      <span className="rounded-full bg-indigo-500/12 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
                        {t("chat.identity.ownerAgent", { owner: author?.name ?? systemLabel })}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onJumpToMessage(reply.id)}
                      className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[11px] text-muted hover:text-brand"
                    >
                      <span>#{reply.seq}</span>
                      <ArrowUpRight size={11} aria-hidden="true" />
                    </button>
                  </div>

                  <div className="max-h-52 overflow-y-auto break-words text-xs leading-relaxed text-fg">
                    <Markdown>{reply.content}</Markdown>
                  </div>

                  {reply.reviewedDiff ? <TeamDiffReceipt report={reply.reviewedDiff} /> : null}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-2">
                  <button
                    type="button"
                    onClick={() => onMessageAction("command", reply.id)}
                    className="rounded-full border border-border bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-fg hover:border-brand/40 hover:text-brand motion-safe:transition-colors"
                  >
                    {t("access.toCommand")}
                  </button>
                  {owner ? (
                    <button
                      type="button"
                      onClick={() => onMessageAction("task", reply.id)}
                      className="inline-flex items-center gap-1 rounded-full border border-brand/35 bg-brand/10 px-2.5 py-1 text-[11px] font-medium text-brand hover:bg-brand/15 motion-safe:transition-colors"
                    >
                      <ClipboardList size={11} aria-hidden="true" />
                      {t("chat.compare.adoptAsTask")}
                    </button>
                  ) : null}
                  {owner ? (
                    <button
                      type="button"
                      onClick={() => onMessageAction("plan", reply.id)}
                      className="rounded-full border border-border bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-fg hover:border-brand/40 hover:text-brand motion-safe:transition-colors"
                    >
                      {t("page.draftPlan")}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onQuoteReply(reply.id)}
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-muted hover:border-brand/40 hover:text-fg motion-safe:transition-colors"
                  >
                    <CornerUpLeft size={11} aria-hidden="true" />
                    {t("page.quoteAction")}
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      ) : null}
    </div>
  );
}
