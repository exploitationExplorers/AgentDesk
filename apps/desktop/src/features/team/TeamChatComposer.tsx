import { ArrowUp, CornerUpLeft, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TeamDetail } from "@agentdesk/shared";
import {
  resolveAuthorShortName,
  truncateMessageExcerpt,
  type TeamChatGraph,
} from "./team-chat-graph";
import { TeamChatKnowledgeOption } from "./TeamChatKnowledgeOption";
import { TeamChatReviewer } from "./TeamChatReviewer";
import { TeamChatCollaborationOption } from "./TeamChatCollaboration";
import type { useTeamDiscussion } from "./use-team-discussion";

interface TeamChatComposerProps {
  data: TeamDetail;
  graph: TeamChatGraph;
  discussion: ReturnType<typeof useTeamDiscussion>;
}

export function TeamChatComposer({ data, graph, discussion }: TeamChatComposerProps) {
  const { t } = useTranslation("team");
  const {
    draft,
    setDraft,
    reply,
    setReply,
    mentions,
    setMentions,
    mentionConnectionIds,
    setMentionConnectionIds,
    broadcastAgents,
    setBroadcastAgents,
    sending,
    submitDraft,
  } = discussion;

  const replyMessage = reply ? graph.messagesById.get(reply) : undefined;
  const replyAuthor = replyMessage
    ? resolveAuthorShortName(
        replyMessage,
        graph.membersById,
        graph.connectionsById,
        t("page.systemActivity"),
      )
    : undefined;
  const replyExcerpt = replyMessage ? truncateMessageExcerpt(replyMessage.content, 48) : "";

  return (
    <form
      className="team-composer bg-surface max-xl:max-h-44! max-xl:overflow-y-auto! max-xl:px-3! max-xl:py-2! max-xl:gap-1.5!"
      onSubmit={(event) => {
        event.preventDefault();
        submitDraft();
      }}
    >
      <div className="rounded-2xl border border-border bg-surface-2/60 p-2.5 focus-within:border-brand/50 focus-within:bg-surface focus-within:ring-2 focus-within:ring-brand/15 motion-safe:transition-all">
        {reply ? (
          <div className="cc-composer-reply mb-2 flex items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3 py-1.5 text-xs text-muted">
            <span className="flex min-w-0 items-center gap-1.5 truncate">
              <CornerUpLeft size={12} aria-hidden="true" className="shrink-0 text-brand" />
              <span className="truncate">
                {t("page.quote")}
                {replyMessage && replyAuthor
                  ? `${replyAuthor} #${replyMessage.seq}${replyExcerpt ? ` · ${replyExcerpt}` : ""}`
                  : replyExcerpt}
              </span>
            </span>
            <button
              aria-label={t("page.cancelQuote")}
              type="button"
              onClick={() => setReply(undefined)}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-fg motion-safe:transition-colors"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        ) : null}

        <label className="team-sr" htmlFor="team-draft">
          {t("page.sendToProject")}
        </label>
        <textarea
          id="team-draft"
          className="max-xl:min-h-0! max-xl:px-2.5! max-xl:py-1.5! max-xl:text-xs! max-xl:leading-snug!"
          placeholder={t("page.messagePlaceholder")}
          value={draft}
          maxLength={12000}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              (event.metaKey || event.ctrlKey) &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              submitDraft();
            }
          }}
          rows={2}
        />

        <div className="team-compose-bottom flex-wrap max-xl:grid! max-xl:grid-cols-[minmax(0,1fr)_auto]! max-xl:items-center! max-xl:gap-x-2! max-xl:gap-y-1.5! max-xl:[&>button]:col-start-2! max-xl:[&>button]:row-start-1! max-xl:[&>button]:self-start!">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-xl:col-start-1! max-xl:row-start-1!">
            <select
              aria-label={t("page.mentionMember")}
              value=""
              className="border border-border text-fg motion-safe:transition-colors hover:border-brand/40"
              onChange={(event) => {
                if (
                  event.target.value &&
                  !mentions.includes(event.target.value) &&
                  mentions.length < 30
                ) {
                  setMentions([...mentions, event.target.value]);
                }
              }}
            >
              <option value="">@ {t("page.mentionMember")}</option>
              {data.members
                .filter((member) => !member.revoked)
                .map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
            </select>

            {graph.activeConnections.length > 0 ? (
              <select
                aria-label={t("page.mentionConnection")}
                value=""
                className="border border-border text-fg motion-safe:transition-colors hover:border-brand/40"
                onChange={(event) => {
                  if (
                    event.target.value &&
                    !mentionConnectionIds.includes(event.target.value) &&
                    mentionConnectionIds.length < 30
                  ) {
                    setMentionConnectionIds([...mentionConnectionIds, event.target.value]);
                  }
                }}
              >
                <option value="">@ {t("page.mentionConnection")}</option>
                {graph.activeConnections.map(({ connection, member }) => (
                  <option key={connection.id} value={connection.id}>
                    {member.name} · {connection.name}
                  </option>
                ))}
              </select>
            ) : null}

            {discussion.canReview && (
              <TeamChatReviewer
                options={graph.recipients.filter((option) => option.id !== mentionConnectionIds[0])}
                value={discussion.reviewConnectionId}
                onChange={discussion.setReviewConnectionId}
                disabled={sending}
              />
            )}
            {discussion.canReview && discussion.reviewConnectionId && (
              <TeamChatCollaborationOption
                enabled={discussion.collaboration}
                setEnabled={discussion.setCollaboration}
                sending={sending}
              />
            )}
            {discussion.knowledgeVisible && (
              <TeamChatKnowledgeOption
                {...discussion.knowledgeOption}
                writable={discussion.writable}
                target={graph.recipients.find((o) => o.id === mentionConnectionIds[0])?.label ?? ""}
                sending={sending}
              />
            )}
            {discussion.tooLong && (
              <span role="alert" className="text-xs text-danger">
                {t("collab.tooLong")}
              </span>
            )}
            <button
              type="button"
              aria-pressed={broadcastAgents}
              className={`rounded-full border px-2.5 py-1 text-xs motion-safe:transition-colors ${
                broadcastAgents
                  ? "border-brand bg-brand/15 font-medium text-brand"
                  : "border-border bg-surface text-muted hover:border-brand/35 hover:text-fg"
              }`}
              onClick={() => setBroadcastAgents(!broadcastAgents)}
            >
              @{t("page.broadcastAgents")}
            </button>
          </div>

          <span className="flex flex-wrap items-center gap-1 max-xl:empty:hidden max-xl:col-span-2! max-xl:row-start-2!">
            {broadcastAgents ? (
              <button
                type="button"
                className="rounded-full border border-violet-500/35 bg-violet-500/10 px-2 py-0.5 text-xs font-medium text-violet-700 hover:bg-violet-500/15 dark:text-violet-300 motion-safe:transition-colors"
                onClick={() => setBroadcastAgents(false)}
              >
                @{t("page.broadcastAgentsTag")} ×
              </button>
            ) : null}
            {mentions.map((id) => (
              <button
                type="button"
                key={id}
                className="rounded-full border border-border bg-surface px-2 py-0.5 text-xs text-fg hover:border-brand/40 motion-safe:transition-colors"
                onClick={() => setMentions(mentions.filter((value) => value !== id))}
              >
                @{graph.membersById.get(id)?.name} ×
              </button>
            ))}
            {mentionConnectionIds.map((id) => {
              const entry = graph.connectionsById.get(id);
              const label = entry
                ? `${entry.member.name} · ${entry.connection.name}`
                : id.slice(0, 8);
              return (
                <button
                  type="button"
                  key={`conn-${id}`}
                  className="rounded-full border border-brand/30 bg-brand/10 px-2 py-0.5 text-xs font-medium text-brand hover:bg-brand/15 motion-safe:transition-colors"
                  onClick={() =>
                    setMentionConnectionIds(mentionConnectionIds.filter((value) => value !== id))
                  }
                >
                  @{label} ×
                </button>
              );
            })}
          </span>

          <button
            type="submit"
            aria-label={t("page.sendMessage")}
            title={t("chat.composer.shortcutHint")}
            disabled={
              !discussion.writable ||
              sending ||
              !draft.trim() ||
              discussion.tooLong ||
              discussion.invalidKnowledge
            }
            className="motion-safe:transition-transform motion-safe:hover:scale-105"
          >
            <ArrowUp size={19} aria-hidden="true" />
          </button>
        </div>
      </div>
    </form>
  );
}
