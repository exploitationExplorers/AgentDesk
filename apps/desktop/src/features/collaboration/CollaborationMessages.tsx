import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Check, CornerUpLeft, ExternalLink, Loader2 } from "lucide-react";
import { memo, useState } from "react";
import {
  inboxTargets,
  inboxMemberId,
  type Approval,
  type CollaborationMessage,
} from "@agentdesk/shared";
import { Markdown } from "../../components/Markdown";
import { RunningLightBorder } from "../../components/execution-light/ExecutionLight";
import { api } from "../../lib/api";
import { http } from "../../lib/http";
import { SavedSteps } from "../chat/Steps";
import { CollaborationAvatar } from "./CollaborationAvatar";
import { collaborationError, collaborationRoleLabels } from "./CollaborationDialogs";
import { localInboxSeatFromAuthor } from "./local-inbox";

function evidenceUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

function stripMarkdownPreview(value: string): string {
  return value
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

export const CollaborationMessageRow = memo(function CollaborationMessageRow({
  message,
  reply,
  memberNames,
  localInbox = false,
  onReply,
}: {
  message: CollaborationMessage;
  reply?: CollaborationMessage;
  memberNames: ReadonlyMap<string, string>;
  localInbox?: boolean;
  onReply: (message: CollaborationMessage) => void;
}) {
  const { t, i18n } = useTranslation("team");
  const owner = message.author.kind === "owner";
  const time = new Date(message.createdAt);
  const seat = localInbox ? localInboxSeatFromAuthor(message.author) : null;
  const roleLabel = seat
    ? t(`discussion.localInbox.roles.${seat}`)
    : message.role
      ? collaborationRoleLabels[message.role]
      : null;
  if (message.author.kind === "system")
    return <div className="cc-system-message">{message.content}</div>;
  return (
    <article
      id={`cc-message-${message.id}`}
      className={`cc-message ${owner ? "cc-message-owner" : ""}`}
      data-message-id={message.id}
    >
      <CollaborationAvatar
        agent={owner ? undefined : message.author.agent}
        name={owner ? undefined : message.author.name}
      />
      <div className="cc-message-content">
        <div className="cc-who">
          <b>{owner ? t("discussion.localInbox.you") : message.author.name}</b>
          {localInbox ? <span className="font-mono">#{message.seq}</span> : null}
          <span>
            {Number.isNaN(time.getTime())
              ? ""
              : time.toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit" })}
          </span>
          {roleLabel ? <span>{roleLabel}</span> : null}
        </div>
        <div className="cc-bubble">
          {message.status === "streaming" ? <RunningLightBorder active color="#9270be" /> : null}
          {reply ? (
            <button
              className="cc-quote"
              type="button"
              onClick={() =>
                document.getElementById(`cc-message-${reply.id}`)?.scrollIntoView({
                  block: "center",
                  behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
                    ? "instant"
                    : "smooth",
                })
              }
            >
              <b>{reply.author.name}</b>
              <span>{stripMarkdownPreview(reply.content)}</span>
            </button>
          ) : null}
          {message.content ? (
            <Markdown>{message.content}</Markdown>
          ) : message.status === "streaming" ? (
            <span className="cc-writing">正在整理思路…</span>
          ) : null}
          {message.mentionIds.length ? (
            <div className="cc-message-mentions">
              {message.mentionIds.map((id) => (
                <span key={id}>@{memberNames.get(id) ?? "成员"}</span>
              ))}
            </div>
          ) : null}
        </div>
        {message.toolCalls.length ? (
          <details className="cc-tools">
            <summary>{message.toolCalls.length} 步处理记录</summary>
            <SavedSteps calls={message.toolCalls} />
          </details>
        ) : null}
        {message.evidence.length ? (
          <div className="cc-evidence">
            {message.evidence.map((item, index) => {
              const url = evidenceUrl(item.url);
              return url ? (
                <a
                  key={`${item.url}-${index}`}
                  href={url.href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink size={12} />
                  {url.hostname}
                  <span>{index + 1}</span>
                </a>
              ) : null;
            })}
          </div>
        ) : null}
        <div className="cc-message-foot">
          {localInbox && owner ? (
            <span>
              {t("discussion.localInbox.queuedLabel", {
                names: inboxTargets(message, reply)
                  .map((target) => memberNames.get(inboxMemberId(target)) ?? target)
                  .join(" / "),
              })}
            </span>
          ) : null}
          {message.status === "failed" ? (
            <span className="cc-error">这条回复未完成</span>
          ) : message.status === "cancelled" ? (
            <span>已停止，保留已有内容</span>
          ) : message.status === "streaming" ? (
            <span>正在回复</span>
          ) : null}
          <button type="button" className="cc-reply-button" onClick={() => onReply(message)}>
            <CornerUpLeft size={12} />
            引用
          </button>
        </div>
      </div>
    </article>
  );
});

export function CollaborationApproval({
  approval,
  roomId,
}: {
  approval: Approval;
  roomId: string;
}) {
  const client = useQueryClient();
  const [answer, setAnswer] = useState("");
  const question = approval.kind === "question";
  const resolve = useMutation({
    mutationFn: (approved: boolean) =>
      question
        ? http.post<Approval>(`/approvals/${encodeURIComponent(approval.id)}/answer`, {
            text: approved ? answer.trim() : "跳过",
          })
        : api.resolveApproval(approval.id, approved),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["collaboration", "room", roomId] });
      void client.invalidateQueries({ queryKey: ["approvals"] });
    },
  });
  return (
    <section className="cc-approval" aria-label={question ? "回答问题" : "确认操作"}>
      <h3>{approval.title}</h3>
      <p>{approval.detail}</p>
      {question ? (
        <label className="cc-field">
          你的回答
          <textarea
            value={answer}
            onChange={(event) => setAnswer(event.target.value)}
            rows={3}
            placeholder="补充信息，让讨论继续。"
          />
        </label>
      ) : null}
      {resolve.error ? (
        <p className="cc-error" role="alert">
          {collaborationError(resolve.error)}
        </p>
      ) : null}
      <div className="cc-decision-buttons">
        <button
          disabled={resolve.isPending || (question && !answer.trim())}
          onClick={() => resolve.mutate(true)}
        >
          {resolve.isPending ? <Loader2 className="cc-spin" size={14} /> : <Check size={14} />}
          {question ? "发送回答" : "允许这次操作"}
        </button>
        <button disabled={resolve.isPending} onClick={() => resolve.mutate(false)}>
          {question ? "跳过" : "暂不执行"}
        </button>
      </div>
    </section>
  );
}
