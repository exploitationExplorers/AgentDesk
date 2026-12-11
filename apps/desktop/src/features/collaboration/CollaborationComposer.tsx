import type { CollaborationMember, CollaborationMessage } from "@agentdesk/shared";
import { LiquidCallButton, cn } from "@agentdesk/ui";
import { ArrowUp, Mic, Sparkles, X } from "lucide-react";
import { useState, type RefObject } from "react";
import { CollaborationAvatar } from "./CollaborationAvatar";

export function CollaborationComposer({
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
  inputRef: RefObject<HTMLInputElement | null>;
  draft: string;
  replyTo: CollaborationMessage | null;
  roomMembers: CollaborationMember[];
  pending: boolean;
  onDraftChange: (value: string) => void;
  onClearReply: () => void;
  onMentionClick: (member: CollaborationMember) => void;
  onSubmit: () => void;
}) {
  const [recording, setRecording] = useState(false);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      className="shrink-0 border-t border-border/75 bg-surface/35 px-5 py-3 backdrop-blur-md"
    >
      {replyTo ? (
        <div className="mb-2 flex items-center justify-between rounded-xl border border-border bg-surface-2/75 px-3 py-1.5 text-[11.5px] text-muted">
          <span className="truncate">
            回复 <b className="text-fg">{replyTo.author.name}</b>：{replyTo.content}
          </span>
          <button
            type="button"
            aria-label="取消引用"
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
            </button>
          ))}
        </div>
      ) : null}

      <div className="lb-glass flex items-center gap-2 rounded-2xl p-1.5 pl-3.5 focus-within:ring-2 focus-within:ring-brand/30">
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          placeholder="以你的身份发消息，或 @ 指定本机/外地朋友的 Agent 协作…"
          className="h-8 min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-subtle"
        />
        {recording ? (
          <span className="inline-flex items-center gap-0.5 px-1" aria-label="语音波形">
            <span className="h-2 w-0.5 animate-pulse rounded-full bg-danger" />
            <span className="h-3.5 w-0.5 animate-pulse rounded-full bg-danger [animation-delay:120ms]" />
            <span className="h-2.5 w-0.5 animate-pulse rounded-full bg-danger [animation-delay:240ms]" />
            <span className="h-4 w-0.5 animate-pulse rounded-full bg-danger [animation-delay:360ms]" />
          </span>
        ) : null}
        <button
          type="button"
          aria-label="语音输入"
          onClick={() => setRecording((prev) => !prev)}
          className={cn(
            "inline-grid h-8 w-8 shrink-0 place-items-center rounded-xl transition-colors",
            recording ? "bg-danger/15 text-danger" : "text-muted hover:bg-surface-2 hover:text-fg",
          )}
        >
          <Mic className="h-3.5 w-3.5" />
        </button>
        <LiquidCallButton type="submit" size="sm" disabled={!draft.trim() || pending}>
          <ArrowUp className="h-3.5 w-3.5" />
          发送
        </LiquidCallButton>
      </div>
    </form>
  );
}
