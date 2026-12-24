import { CornerUpLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TeamMessage } from "@agentdesk/shared";
import { truncateMessageExcerpt } from "./team-chat-graph";

interface TeamChatQuotePreviewProps {
  replyToId: string;
  targetMessage?: TeamMessage;
  targetAuthorLabel?: string;
  isOperationReceipt: boolean;
  onJumpToMessage: (messageId: string) => void;
}

export function TeamChatQuotePreview({
  replyToId,
  targetMessage,
  targetAuthorLabel,
  isOperationReceipt,
  onJumpToMessage,
}: TeamChatQuotePreviewProps) {
  const { t } = useTranslation("team");
  const excerpt = targetMessage ? truncateMessageExcerpt(targetMessage.content, 44) : "";
  const seqLabel = targetMessage ? `#${targetMessage.seq}` : "";
  const authorPrefix = targetAuthorLabel ? `${targetAuthorLabel} ` : "";
  const summaryText = isOperationReceipt
    ? seqLabel || t("chat.quote.unavailable")
    : excerpt
      ? `${authorPrefix}${seqLabel ? `${seqLabel} · ` : ""}${excerpt}`
      : `${authorPrefix}${seqLabel || t("chat.quote.unavailable")}`;

  return (
    <a
      className="cc-quote mb-2 flex! max-w-full min-w-0 flex-row! flex-nowrap! items-center! gap-1.5 overflow-hidden whitespace-nowrap rounded-r-lg border-l-2 border-brand! bg-surface/95! px-2.5 py-1 text-xs font-medium text-fg! hover:bg-surface! hover:text-brand! focus-visible:outline-2 focus-visible:outline-brand motion-safe:transition-colors [&_svg]:shrink-0 [&>*:not(svg)]:min-w-0 [&>*:not(svg)]:truncate"
      href={`#team-message-${replyToId}`}
      title={
        targetMessage && targetAuthorLabel
          ? t("chat.quote.jumpAria", { seq: targetMessage.seq, name: targetAuthorLabel })
          : undefined
      }
      onClick={(event) => {
        event.preventDefault();
        onJumpToMessage(replyToId);
      }}
    >
      <CornerUpLeft size={12} aria-hidden="true" className="shrink-0 text-brand" />
      <span className="min-w-0 truncate">
        {t("page.quote")}
        {summaryText}
      </span>
    </a>
  );
}
