import { useTranslation } from "react-i18next";
import { type TeamMessage, teamChatReplyBudget } from "@agentdesk/shared";
import type { TeamChatGraph } from "./team-chat-graph";
import type { useTeamDiscussion } from "./use-team-discussion";

export function TeamChatRuleStatus({
  message,
  graph,
  canManage,
  discussion,
}: {
  message: TeamMessage;
  graph: TeamChatGraph;
  canManage: boolean;
  discussion: ReturnType<typeof useTeamDiscussion>;
}) {
  const { t } = useTranslation("team");
  const { rule, ruleRun: run } = message;
  if (!rule || !run) return null;
  const connectionId = rule.participants[0]!.connectionId;
  const count = graph.ruleReplyCounts.get(message.id) ?? 0;
  return (
    <section className="mt-2 rounded-xl border bg-surface/80 p-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <strong>{t(`rules.${rule.mode}`)}</strong>
        <span role="status">
          {t(`rules.${run.status}`)} · {count}/{teamChatReplyBudget(rule)}
        </span>
        {run.reason && <span>{t(`rules.${run.reason}`)}</span>}
        {canManage && run.status === "active" && (
          <button
            type="button"
            className="ml-auto rounded-full border border-danger/30 px-2 py-1 text-danger"
            disabled={discussion.cancelling}
            onClick={() => discussion.cancel({ messageId: message.id, connectionId })}
          >
            {t("rules.stop")}
          </button>
        )}
      </div>
      <ol className="mt-1 grid gap-1 text-muted">
        {rule.participants.map(({ connectionId: id, duty }, i) => (
          <li key={id} className="[overflow-wrap:anywhere]">
            #{i + 1} {graph.connectionsById.get(id)?.connection.name ?? t("rules.missing")}
            {duty && " · " + duty}
          </li>
        ))}
      </ol>
    </section>
  );
}
