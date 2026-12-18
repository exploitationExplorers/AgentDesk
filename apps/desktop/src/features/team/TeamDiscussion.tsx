import { ImportReceipt } from "./imports/ImportReceipt";
import { useLayoutEffect } from "react";
import { ArrowUp, ClipboardList, CornerUpLeft, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TeamDetail } from "@agentdesk/shared";
import { Markdown } from "../../components/Markdown";
import { TeamAgentIcon } from "./command/TeamAgentIcon";
import type { useTeamDiscussion } from "./use-team-discussion";

type MessageAction = "command" | "task" | "plan" | "operations";

interface TeamDiscussionProps {
  data: TeamDetail;
  discussion: ReturnType<typeof useTeamDiscussion>;
  onMessageAction: (action: MessageAction, messageId: string, operationId?: string) => void;
}

export function TeamDiscussion({ data, discussion, onMessageAction }: TeamDiscussionProps) {
  const { t, i18n } = useTranslation("team");
  const owner = data.me.role === "owner";
  const taskTitles = new Map(data.tasks.map((task) => [task.id, task.title]));
  const { draft, setDraft, reply, setReply, mentions, setMentions, bottom, sending, submitDraft } =
    discussion;
  useLayoutEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [bottom, data.room.id]);
  return (
    <>
      <div className="team-messages" aria-label={t("page.projectMessages")}>
        {!data.messages.length ? <p className="team-muted">{t("page.emptyMessages")}</p> : null}
        {data.messages.map((message) => {
          const author = data.members.find((member) => member.id === message.authorId);
          const isMine = message.authorId === data.me.id && message.authorKind === "human";
          const isAgent = message.authorKind === "agent";
          return (
            <article
              className={`cc-message ${isMine ? "mine cc-message-owner" : ""} ${message.authorKind === "system" ? "team-system" : ""}`}
              key={message.id}
              id={`team-message-${message.id}`}
              tabIndex={-1}
            >
              <span className={isAgent && author?.executor ? "cc-avatar" : "cc-owner-avatar"}>
                {message.authorKind === "system" ? (
                  "◎"
                ) : isAgent && author?.executor ? (
                  <TeamAgentIcon executor={author.executor} fallback={author.name} size={20} />
                ) : (
                  author?.name.slice(0, 1)
                )}
              </span>
              <div className="cc-message-content">
                <div className="cc-who">
                  <b>
                    {message.authorKind === "system" ? t("page.systemActivity") : author?.name}
                    {isAgent ? ` ${t("page.agentSuffix")}` : ""}
                  </b>
                  {isAgent && author?.executor ? (
                    <span className="cc-role-badge">{author.executor}</span>
                  ) : null}
                  <span>
                    {new Date(message.createdAt).toLocaleTimeString(i18n.language, {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                <div className="cc-bubble">
                  {message.taskId && taskTitles.has(message.taskId) ? (
                    <p className="mb-2 text-xs text-muted">
                      {t("page.taskFollowUp", { task: taskTitles.get(message.taskId) })}
                    </p>
                  ) : null}
                  {message.replyToId ? (
                    <a
                      className="cc-quote"
                      href={`#team-message-${message.replyToId}`}
                      onClick={(event) => {
                        event.preventDefault();
                        document
                          .getElementById(`team-message-${message.replyToId}`)
                          ?.scrollIntoView({ block: "center" });
                      }}
                    >
                      {t("page.quote")}
                      {message.operationReceipt
                        ? `#${data.messages.find((item) => item.id === message.replyToId)?.seq}`
                        : data.messages
                            .find((item) => item.id === message.replyToId)
                            ?.content.slice(0, 120)}
                    </a>
                  ) : null}
                  {message.importReceipt ? (
                    <ImportReceipt receipt={message.importReceipt} />
                  ) : message.operationReceipt && message.replyToId ? (
                    <button
                      type="button"
                      onClick={() =>
                        onMessageAction(
                          "operations",
                          message.replyToId!,
                          message.operationReceipt?.operationId,
                        )
                      }
                      className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-left text-xs"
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
                        <span>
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
                  {message.mentionIds.map((id) => (
                    <small key={id}>
                      {" "}
                      @{data.members.find((member) => member.id === id)?.name}
                    </small>
                  ))}
                </div>
                {message.authorKind !== "system" ? (
                  <div className="team-message-actions">
                    <button
                      type="button"
                      className="cc-reply-button"
                      onClick={() => onMessageAction("command", message.id)}
                    >
                      {t("access.toCommand")}
                    </button>
                    {owner && (
                      <button
                        type="button"
                        className="cc-reply-button"
                        onClick={() => onMessageAction("task", message.id)}
                      >
                        <ClipboardList size={12} />
                        {t("page.assignFromMessage")}
                      </button>
                    )}
                    {owner && (
                      <button
                        type="button"
                        className="cc-reply-button"
                        onClick={() => onMessageAction("plan", message.id)}
                      >
                        {t("page.draftPlan")}
                      </button>
                    )}
                    <button className="cc-reply-button" onClick={() => setReply(message.id)}>
                      <CornerUpLeft size={12} />
                      {t("page.quoteAction")}
                    </button>
                    <button
                      className="cc-reply-button"
                      onClick={() => onMessageAction("operations", message.id)}
                    >
                      {t("page.linkOperation")}
                    </button>
                  </div>
                ) : null}
              </div>
            </article>
          );
        })}
        <div ref={bottom} />
      </div>
      <form
        className="team-composer"
        onSubmit={(event) => {
          event.preventDefault();
          submitDraft();
        }}
      >
        {reply ? (
          <div className="cc-composer-reply">
            {t("page.quote")}
            {data.messages.find((message) => message.id === reply)?.content.slice(0, 80)}
            <button
              aria-label={t("page.cancelQuote")}
              type="button"
              onClick={() => setReply(undefined)}
            >
              <X size={14} />
            </button>
          </div>
        ) : null}
        <label className="team-sr" htmlFor="team-draft">
          {t("page.sendToProject")}
        </label>
        <textarea
          id="team-draft"
          placeholder={t("page.messagePlaceholder")}
          value={draft}
          maxLength={12000}
          onChange={(event) => setDraft(event.target.value)}
          rows={2}
        />
        <div className="team-compose-bottom">
          <select
            aria-label={t("page.mentionMember")}
            value=""
            onChange={(event) => {
              if (event.target.value && !mentions.includes(event.target.value))
                setMentions([...mentions, event.target.value]);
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
          <span>
            {mentions.map((id) => (
              <button
                type="button"
                key={id}
                onClick={() => setMentions(mentions.filter((value) => value !== id))}
              >
                @{data.members.find((member) => member.id === id)?.name} ×
              </button>
            ))}
          </span>
          <button aria-label={t("page.sendMessage")} disabled={sending || !draft.trim()}>
            <ArrowUp size={19} />
          </button>
        </div>
      </form>
    </>
  );
}
