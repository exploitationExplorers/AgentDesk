import { teamChatListening } from "@agentdesk/shared";
import { ClipboardList, CornerUpLeft, LayoutDashboard, ListTodo, Link2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TeamDetail, TeamMessage } from "@agentdesk/shared";
import { Markdown } from "../../components/Markdown";
import { TeamAgentIcon } from "./command/TeamAgentIcon";
import { ImportReceipt } from "./imports/ImportReceipt";
import { TeamChatRuleStatus } from "./TeamChatRuleStatus";
import { TeamChatCompareCard } from "./TeamChatCompareCard";
import { TeamChatDeliveries } from "./TeamChatDeliveries";
import { TeamChatCollaboration } from "./TeamChatCollaboration";
import { TeamChatQuotePreview } from "./TeamChatQuotePreview";
import { TeamChatHandoffTrail } from "./TeamChatTrail";
import { TeamChatWorkstream, type WorkstreamMemoryStatus } from "./TeamChatWorkstream";
import { TeamDiffReceipt } from "./TeamDiffReceipt";
import { TeamDiffReviewCommand } from "./TeamDiffReviewCommand";
import {
  resolveAgentExecutor,
  resolveAuthorShortName,
  type TeamChatGraph,
} from "./team-chat-graph";
import type { useTeamDiscussion } from "./use-team-discussion";

export type TeamMessageAction = "command" | "task" | "plan" | "operations";

interface TeamChatMessageItemProps {
  data: TeamDetail;
  message: TeamMessage;
  graph: TeamChatGraph;
  systemLabel: string;
  owner: boolean;
  canRunDiffReview: boolean;
  myConnectionIds: ReadonlySet<string>;
  canManage: boolean;
  isHighlighted: boolean;
  memoryByTask: ReadonlyMap<string, WorkstreamMemoryStatus>;
  recall?: React.ReactNode;
  discussion: ReturnType<typeof useTeamDiscussion>;
  onOpenTask: (taskId: string) => void;
  onOpenMemory?: (taskId: string) => void;
  onJumpToMessage: (messageId: string) => void;
  onMessageAction: (action: TeamMessageAction, messageId: string, operationId?: string) => void;
}

export function TeamChatMessageItem({
  data,
  message,
  graph,
  systemLabel,
  owner,
  canRunDiffReview,
  myConnectionIds,
  canManage,
  isHighlighted,
  memoryByTask,
  recall,
  discussion,
  onOpenTask,
  onOpenMemory,
  onJumpToMessage,
  onMessageAction,
}: TeamChatMessageItemProps) {
  const { t, i18n } = useTranslation("team");
  const author = graph.membersById.get(message.authorId);
  const isMine = message.authorId === data.me.id && message.authorKind === "human";
  const isAgent = message.authorKind === "agent";
  const isSystem = message.authorKind === "system";
  const agentExecutor = resolveAgentExecutor(message, graph.membersById, graph.connectionsById);
  const authorShortName = resolveAuthorShortName(
    message,
    graph.membersById,
    graph.connectionsById,
    systemLabel,
  );
  const tasks = graph.tasksBySource.get(message.id);
  const trail = graph.trailByMessageId.get(message.id);
  const comparableReplies =
    !message.deliveryReview && message.authorKind === "human" && trail
      ? [...trail.replyByConnectionId.values()]
      : [];
  const replyToId = message.replyToId;
  const hasLiveDelivery = (message.deliveries ?? []).some(
    (delivery) => delivery.status === "running" || delivery.status === "queued",
  );
  const showDiffReviewCommand =
    canRunDiffReview &&
    myConnectionIds.size > 0 &&
    message.deliveryReview?.reviewDiff === true &&
    (message.deliveries ?? []).some(
      (delivery) => delivery.status === "queued" && myConnectionIds.has(delivery.connectionId),
    );
  const reviewedDiff = isAgent ? message.reviewedDiff : undefined;
  const authorConnection = message.authorConnectionId
    ? graph.connectionsById.get(message.authorConnectionId)?.connection
    : undefined;
  const isHandoffMessage = Boolean(trail?.isHandoff || trail?.isChainedHandoff);
  const isFollowupMessage = Boolean(trail?.isFollowup);

  const bubbleTone = isSystem
    ? ""
    : isMine
      ? "border border-brand/20 bg-brand/[0.06]"
      : isHandoffMessage
        ? "border border-violet-500/20 bg-surface-2/95"
        : isFollowupMessage
          ? "border border-brand/20 bg-surface-2/95"
          : isAgent
            ? "border border-border bg-surface-2/90"
            : "border border-emerald-500/20 bg-emerald-500/[0.06]";

  return (
    <article
      className={`cc-message group rounded-2xl motion-safe:transition-all ${
        isMine ? "mine cc-message-owner" : ""
      } ${isSystem ? "team-system" : ""} ${
        isHighlighted ? "bg-brand/[0.05] ring-2 ring-brand/40" : ""
      }`}
      id={`team-message-${message.id}`}
      tabIndex={-1}
    >
      <span className={`relative ${isAgent && agentExecutor ? "cc-avatar" : "cc-owner-avatar"}`}>
        {isSystem ? (
          <span aria-hidden="true">◎</span>
        ) : isAgent && agentExecutor ? (
          <TeamAgentIcon executor={agentExecutor} fallback={author?.name} size={20} />
        ) : (
          author?.name.slice(0, 1)
        )}
        {hasLiveDelivery ? (
          <span
            aria-hidden="true"
            className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface bg-brand motion-safe:animate-pulse"
          />
        ) : null}
      </span>

      <div
        className={
          tasks || comparableReplies.length >= 2
            ? "cc-message-content w-full"
            : "cc-message-content"
        }
      >
        <div className="cc-who">
          <b>{isSystem ? systemLabel : isAgent ? (agentExecutor ?? author?.name) : author?.name}</b>
          {!isSystem && !isAgent ? (
            <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
              {author?.role === "owner" ? t("chat.identity.owner") : t("chat.identity.human")}
            </span>
          ) : null}
          {isAgent ? (
            <span className="rounded-full bg-indigo-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-indigo-700 dark:text-indigo-300">
              {t("chat.identity.ownerAgent", { owner: author?.name ?? systemLabel })}
            </span>
          ) : null}
          {isAgent && authorConnection?.chatMode ? (
            <span className="rounded-md border border-border bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-muted">
              {t(
                teamChatListening(authorConnection)
                  ? "chat.reach.live"
                  : authorConnection.chatMode === "mcp"
                    ? "chat.reach.mcp"
                    : "chat.reach.paired",
              )}
            </span>
          ) : null}
          {!isSystem ? (
            <span className="font-mono text-[11px] text-muted/75">#{message.seq}</span>
          ) : null}
          <span>
            {new Date(message.createdAt).toLocaleTimeString(i18n.language, {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
        </div>

        <div className={`cc-bubble ${bubbleTone}`}>
          {message.taskId && graph.taskTitles.has(message.taskId) ? (
            <p className="mb-2 text-xs text-muted">
              {t("page.taskFollowUp", { task: graph.taskTitles.get(message.taskId) })}
            </p>
          ) : null}

          {replyToId ? (
            <TeamChatQuotePreview
              replyToId={replyToId}
              targetMessage={trail?.parent}
              targetAuthorLabel={trail?.parentAuthorLabel}
              isOperationReceipt={Boolean(message.operationReceipt)}
              onJumpToMessage={onJumpToMessage}
            />
          ) : null}

          {trail ? (
            <TeamChatHandoffTrail
              message={message}
              authorLabel={authorShortName}
              executor={agentExecutor}
              trail={trail}
              connectionsById={graph.connectionsById}
              onJumpToMessage={onJumpToMessage}
            />
          ) : null}

          {message.importReceipt ? (
            <ImportReceipt receipt={message.importReceipt} />
          ) : message.operationReceipt && replyToId ? (
            <button
              type="button"
              onClick={() =>
                onMessageAction("operations", replyToId, message.operationReceipt?.operationId)
              }
              className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-left text-xs hover:border-brand/40 motion-safe:transition-colors"
            >
              <strong>
                {message.operationReceipt.restoration
                  ? t("access.restore")
                  : message.operationReceipt.tool === "record.order.update"
                    ? t("operations.updateOrder")
                    : message.operationReceipt.tool === "record.image.update"
                      ? t("operations.title.updateImage")
                      : t("operations.updateGoal")}
              </strong>
              {message.operationReceipt.environment && (
                <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-muted">
                  {t(
                    message.operationReceipt.environment === "test"
                      ? "operations.testEnvironment"
                      : "operations.productionEnvironment",
                  )}
                </span>
              )}
              <span>
                {message.operationReceipt.check
                  ? `${t(`access.surfaces.${message.operationReceipt.check.surface}`)} · ${t(message.operationReceipt.check.matches ? "access.matched" : "access.mismatch")}`
                  : t(`operations.status.${message.operationReceipt.status}`)}
              </span>
              <span className="font-mono text-muted">
                #{message.operationReceipt.operationId.slice(0, 8)} ↗
              </span>
            </button>
          ) : (
            <Markdown>{message.content}</Markdown>
          )}

          {recall}
          {reviewedDiff ? <TeamDiffReceipt report={reviewedDiff} /> : null}

          {message.broadcastAgents ||
          message.mentionIds.length > 0 ||
          (message.mentionConnectionIds ?? []).length > 0 ? (
            <div
              className={
                isMine
                  ? "mt-1.5 flex flex-wrap items-center gap-1 [&_small]:bg-black/20! [&_small]:text-white! [&_small]:ring-1! [&_small]:ring-white/25!"
                  : "mt-1.5 flex flex-wrap items-center gap-1"
              }
            >
              {message.broadcastAgents ? (
                <small className="rounded-md bg-violet-500/10 px-1.5 py-0.5 font-medium text-violet-700 dark:text-violet-300">
                  @{t("page.broadcastAgentsTag")}
                </small>
              ) : null}
              {message.mentionIds.map((id) => (
                <small
                  key={id}
                  className="rounded-md bg-brand/10 px-1.5 py-0.5 font-medium text-brand"
                >
                  @{graph.membersById.get(id)?.name}
                </small>
              ))}
              {(message.mentionConnectionIds ?? []).map((id) => {
                const entry = graph.connectionsById.get(id);
                const label = entry
                  ? `${entry.member.name} · ${entry.connection.name}`
                  : id.slice(0, 8);
                return (
                  <small
                    key={`conn-${id}`}
                    className="rounded-md bg-brand/10 px-1.5 py-0.5 font-medium text-brand"
                  >
                    @{label}
                  </small>
                );
              })}
            </div>
          ) : null}
        </div>

        {tasks && (
          <TeamChatWorkstream
            tasks={tasks}
            members={data.members}
            onOpenTask={onOpenTask}
            memoryByTask={memoryByTask}
            onOpenMemory={onOpenMemory}
          />
        )}
        {message.rule && message.ruleRun && (
          <TeamChatRuleStatus
            message={message}
            graph={graph}
            canManage={canManage}
            discussion={discussion}
          />
        )}
        {message.workflow && (
          <TeamChatCollaboration
            workflow={message.workflow}
            canManage={canManage}
            jump={onJumpToMessage}
            cancel={() =>
              discussion.cancel({
                messageId: message.id,
                connectionId: message.workflow!.steps[0]!.connectionId,
              })
            }
            cancelling={discussion.cancelling}
          />
        )}
        <TeamChatDeliveries
          message={message}
          canManage={canManage}
          options={graph.recipients}
          discussion={discussion}
          isHandoff={isHandoffMessage}
          replyByConnectionId={trail?.replyByConnectionId}
          onJumpToMessage={onJumpToMessage}
        />
        {comparableReplies.length >= 2 ? (
          <TeamChatCompareCard
            replies={comparableReplies}
            graph={graph}
            systemLabel={systemLabel}
            owner={owner}
            onJumpToMessage={onJumpToMessage}
            onQuoteReply={discussion.setReply}
            onMessageAction={onMessageAction}
          />
        ) : null}
        {showDiffReviewCommand ? <TeamDiffReviewCommand requestId={message.id} /> : null}

        {!isSystem && !recall ? (
          <div className="team-message-actions opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 max-sm:opacity-85 motion-safe:transition-opacity">
            <button
              type="button"
              className="cc-reply-button"
              title={t("access.toCommand")}
              aria-label={t("access.toCommand")}
              onClick={() => onMessageAction("command", message.id)}
            >
              <LayoutDashboard size={15} aria-hidden="true" />
              <span>{t("access.toCommand")}</span>
            </button>
            {owner && (
              <button
                type="button"
                className="cc-reply-button"
                title={t("page.assignFromMessage")}
                aria-label={t("page.assignFromMessage")}
                onClick={() => onMessageAction("task", message.id)}
              >
                <ClipboardList size={15} aria-hidden="true" />
                <span>{t("page.assignFromMessage")}</span>
              </button>
            )}
            {owner && (
              <button
                type="button"
                className="cc-reply-button"
                title={t("page.draftPlan")}
                aria-label={t("page.draftPlan")}
                onClick={() => onMessageAction("plan", message.id)}
              >
                <ListTodo size={15} aria-hidden="true" />
                <span>{t("page.draftPlan")}</span>
              </button>
            )}
            <button
              type="button"
              className="cc-reply-button"
              title={t("page.quoteAction")}
              aria-label={t("page.quoteAction")}
              onClick={() => discussion.setReply(message.id)}
            >
              <CornerUpLeft size={15} aria-hidden="true" />
              <span>{t("page.quoteAction")}</span>
            </button>
            <button
              type="button"
              className="cc-reply-button"
              title={t("page.linkOperation")}
              aria-label={t("page.linkOperation")}
              onClick={() => onMessageAction("operations", message.id)}
            >
              <Link2 size={15} aria-hidden="true" />
              <span>{t("page.linkOperation")}</span>
            </button>
          </div>
        ) : null}
      </div>
    </article>
  );
}
