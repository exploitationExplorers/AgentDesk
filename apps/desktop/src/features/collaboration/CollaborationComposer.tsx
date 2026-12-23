import { useTranslation } from "react-i18next";
import type { CollaborationMember, CollaborationMessage } from "@agentdesk/shared";
import { LiquidCallButton, cn } from "@agentdesk/ui";
import { ArrowUp, Mic, Sparkles, X } from "lucide-react";
import { useState, type RefObject } from "react";
import { LocalInboxRightPanel } from "./LocalInboxRightPanel";
import { CollaborationAvatar } from "./CollaborationAvatar";

export function CollaborationComposer({
  allowDiscussion,
  localInbox = false,
  inputRef,
  draft,
  replyTo,
  roomMembers,
  pending,
  onDraftChange,
  onClearReply,
  onMentionClick,
  onSubmit,
}: {
  allowDiscussion: boolean;
  localInbox?: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  draft: string;
  replyTo: CollaborationMessage | null;
  roomMembers: CollaborationMember[];
  pending: boolean;
  onDraftChange: (value: string) => void;
  onClearReply: () => void;
  onMentionClick: (member: CollaborationMember) => void;
  onSubmit: (messageOnly: boolean) => void;
}) {
  const { t } = useTranslation("team");
  const [messageOnly, setMessageOnly] = useState(false);
  const postOnly = localInbox || messageOnly || !allowDiscussion;
  const [recording, setRecording] = useState(false);
  const inputHint = localInbox
    ? t("discussion.localInbox.inputPlaceholder")
    : t("discussion.input");

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(postOnly);
      }}
      className="shrink-0 border-t border-border/75 bg-surface/35 px-5 py-3 backdrop-blur-md"
    >
      {localInbox ? (
        <details className="shrink-0 border-t border-border px-4 py-1 text-xs text-muted min-[1121px]:hidden">
          <summary className="cursor-pointer py-1">
            {t("discussion.localInbox.copyWakePrompt")}
          </summary>
          <div className="max-h-[36vh] overflow-auto">
            <LocalInboxRightPanel members={roomMembers} onMentionMember={onMentionClick} />
          </div>
        </details>
      ) : null}
      {replyTo ? (
        <div className="mb-2 flex items-center justify-between rounded-xl border border-border bg-surface-2/75 px-3 py-1.5 text-[11.5px] text-muted">
          <span className="truncate">
            {t("discussion.reply")} <b className="text-fg">{replyTo.author.name}</b>：
            {replyTo.content}
          </span>
          <button
            type="button"
            aria-label={t("discussion.clear")}
            onClick={onClearReply}
            className="ml-2 text-subtle hover:text-fg"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {roomMembers.length > 0 ? (
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              onDraftChange(draft.includes("@all agents") ? draft : `${draft}@all agents `)
            }
            className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-brand/10 px-2.5 py-0.5 text-[11.5px] font-semibold text-brand transition-colors hover:bg-brand/15"
          >
            <Sparkles className="h-3 w-3" />
            @all agents
          </button>
          {roomMembers.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onMentionClick(m)}
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface/85 py-0.5 pr-2.5 pl-1 text-[11.5px] font-medium text-fg transition-colors hover:border-brand hover:text-brand"
            >
              <CollaborationAvatar
                agent={m.agent}
                name={m.name}
                className="h-4 w-4 rounded-sm p-0.5"
              />
              <span>@{m.name}</span>
              {localInbox ? (
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
              ) : null}
            </button>
          ))}
        </div>
      ) : null}

      <div className="lb-glass flex items-center gap-2 rounded-2xl p-1.5 pl-3.5 focus-within:ring-2 focus-within:ring-brand/30">
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          aria-label={inputHint}
          placeholder={inputHint}
          className="h-8 min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-subtle"
        />
        {recording ? (
          <span className="inline-flex items-center gap-0.5 px-1" aria-label={t("discussion.wave")}>
            <span className="h-2 w-0.5 animate-pulse rounded-full bg-danger" />
            <span className="h-3.5 w-0.5 animate-pulse rounded-full bg-danger [animation-delay:120ms]" />
            <span className="h-2.5 w-0.5 animate-pulse rounded-full bg-danger [animation-delay:240ms]" />
            <span className="h-4 w-0.5 animate-pulse rounded-full bg-danger [animation-delay:360ms]" />
          </span>
        ) : null}
        <button
          type="button"
          aria-label={t("discussion.voice")}
          onClick={() => setRecording((prev) => !prev)}
          className={cn(
            "inline-grid h-8 w-8 shrink-0 place-items-center rounded-xl transition-colors",
            recording ? "bg-danger/15 text-danger" : "text-muted hover:bg-surface-2 hover:text-fg",
          )}
        >
          <Mic className="h-3.5 w-3.5" />
        </button>
        {localInbox ? null : (
          <select
            className="max-w-28 bg-transparent text-xs text-muted"
            aria-label={t("discussion.mode")}
            disabled={!allowDiscussion}
            value={postOnly ? "message" : "discuss"}
            onChange={(event) => setMessageOnly(event.currentTarget.value === "message")}
          >
            <option value="discuss">{t("discussion.discuss")}</option>
            <option value="message">{t("discussion.message")}</option>
          </select>
        )}
        <LiquidCallButton type="submit" size="sm" disabled={!draft.trim() || pending}>
          <ArrowUp className="h-3.5 w-3.5" />
          {t("discussion.send")}
        </LiquidCallButton>
      </div>
    </form>
  );
}
