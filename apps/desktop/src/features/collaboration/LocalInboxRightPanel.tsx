import { useTranslation } from "react-i18next";
import type { CollaborationMember } from "@agentdesk/shared";
import { Badge, Button } from "@agentdesk/ui";
import { Check, Copy, Inbox } from "lucide-react";
import { useState } from "react";
import { CollaborationAvatar } from "./CollaborationAvatar";
import {
  localInboxReadCommand,
  localInboxReplyCommand,
  localInboxSeat,
  type LocalInboxSeat,
} from "./local-inbox";

export function LocalInboxRightPanel({
  members,
  onMentionMember,
}: {
  members: CollaborationMember[];
  onMentionMember: (member: CollaborationMember) => void;
}) {
  const { t } = useTranslation("team");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyErrorId, setCopyErrorId] = useState<string | null>(null);

  function buildWakePrompt(seat: LocalInboxSeat): string {
    const readCmd = localInboxReadCommand(seat);
    const replyCmd = localInboxReplyCommand(seat);
    return t("discussion.localInbox.wakePrompt", { readCmd, replyCmd });
  }

  async function copyWakePrompt(memberId: string, seat: LocalInboxSeat) {
    const text = buildWakePrompt(seat);
    try {
      await navigator.clipboard.writeText(text);
      setCopyErrorId(null);
      setCopiedId(memberId);
      window.setTimeout(() => setCopiedId((prev) => (prev === memberId ? null : prev)), 1800);
    } catch {
      setCopyErrorId(memberId);
    }
  }

  return (
    <div className="space-y-3" data-testid="local-inbox-right-panel">
      {/* On-demand inbox summary card (static amber indicator, never pulsing online) */}
      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-fg">
            <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
            {t("discussion.localInbox.panelTitle")}
          </span>
          <Inbox className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden="true" />
        </div>
        <p className="mt-1.5 text-[11px] leading-4.5 text-muted">
          {t("discussion.localInbox.panelSubtitle")}
        </p>
      </div>

      {/* Local-inbox seats with explicit design / engineering roles & wake prompts */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-bold tracking-wider text-subtle uppercase">
            {t("discussion.localInbox.membersTitle", { count: members.length })}
          </span>
        </div>

        <div className="grid gap-2">
          {members.map((member) => {
            const seat = localInboxSeat(member);
            const roleLabel = seat
              ? t(`discussion.localInbox.roles.${seat}`)
              : member.modelSelection.model;
            const readCmd = seat ? localInboxReadCommand(seat) : null;
            const copied = copiedId === member.id;
            const failed = copyErrorId === member.id;

            return (
              <div
                key={member.id}
                className="rounded-2xl border border-border/80 bg-surface/85 p-2.5 shadow-xs"
              >
                <button
                  type="button"
                  onClick={() => onMentionMember(member)}
                  title={`@${member.name}`}
                  className="flex w-full items-center gap-2.5 text-left"
                >
                  <CollaborationAvatar agent={member.agent} name={member.name} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[12.5px] font-semibold text-fg">
                        {member.name}
                      </span>
                      <Badge tone="warning" className="shrink-0 px-1.5 py-0 text-[9.5px]">
                        {t("discussion.localInbox.modeBadge")}
                      </Badge>
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-muted">{roleLabel}</div>
                  </div>
                  <span
                    className="h-2 w-2 shrink-0 rounded-full bg-amber-500"
                    aria-label={t("discussion.localInbox.modeBadge")}
                  />
                </button>

                {seat && readCmd ? (
                  <div className="mt-2 border-t border-border/60 pt-2">
                    <div className="mb-1.5 truncate font-mono text-[10px] text-subtle">
                      {t("discussion.localInbox.commandHint", { command: readCmd })}
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      aria-label={t("discussion.localInbox.wakePromptLabel", { name: member.name })}
                      className="h-7 w-full justify-center text-[11px]"
                      onClick={() => void copyWakePrompt(member.id, seat)}
                    >
                      {copied ? (
                        <Check className="h-3 w-3 text-success" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copied
                        ? t("discussion.localInbox.copied")
                        : t("discussion.localInbox.copyWakePrompt")}
                    </Button>
                    {failed ? (
                      <p role="alert" className="mt-1.5 font-mono text-[10px] text-danger">
                        {t("discussion.localInbox.copyFailed", { command: readCmd })}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
