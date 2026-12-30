import type { TeamConversationResult } from "@agentdesk/shared";
import { Button } from "@agentdesk/ui";
import { useTranslation } from "react-i18next";

export function CommandReplyPreview({
  reply,
  allowEdit,
  busy,
  edit,
  plan,
}: {
  reply: TeamConversationResult["reply"];
  allowEdit: boolean;
  busy: boolean;
  edit: (content: string) => void;
  plan: (content: string) => void;
}) {
  const { t } = useTranslation("team");
  if (reply.kind === "answer") {
    if (!allowEdit) return null;
    return (
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        {t("opsStudio.reviewHint")}
        <Button type="button" disabled={busy} onClick={() => edit(reply.answer)}>
          {t("opsStudio.review")}
        </Button>
      </div>
    );
  }
  return (
    <div className="route-proposal mt-3 space-y-2">
      <p className="text-xs text-muted">{t("conversation.preview")}</p>
      <p className="max-h-24 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
        {reply.draft}
      </p>
      <p className="text-xs text-muted">{t("command.disclosure")}</p>
      <Button type="button" variant="primary" disabled={busy} onClick={() => plan(reply.draft)}>
        {t("conversation.confirm")}
      </Button>
    </div>
  );
}
