import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Orbit, History } from "lucide-react";
import type { TeamChatRecallReference, TeamDetail, TeamMessage } from "@agentdesk/shared";
import { useLocateLesson, type LocateLesson } from "../automations/SopMemoryLink";
import { useChatRecall } from "./use-chat-recall";
import { ExperienceImpactButton } from "../ExperienceImpactButton";
import { useReviewLinks } from "../reviews/MemoryReviewCenter";
import { ReaskAction } from "./ReaskAction";
import "./recall.css";

function Source({
  source,
  team,
  token,
  locate,
}: {
  source: TeamChatRecallReference;
  team: TeamDetail;
  token: string;
  locate: LocateLesson;
}) {
  const { t } = useTranslation("team", { keyPrefix: "chatRecall" });
  const { validity, version, currentVersion, entryId } = source;
  const find = useLocateLesson(entryId, team.room.id, token);
  const stale = validity !== "current";
  const label = t(validity === "current" && !source.providedAt ? "associated" : validity, {
    version,
    currentVersion,
  });
  if (validity === "withdrawn" || validity === "inactive") {
    return (
      <ExperienceImpactButton team={team} token={token} entryId={entryId} sourceLabel={label} />
    );
  }
  return (
    <>
      <button
        type="button"
        className="recall-chip"
        data-testid="recall-source"
        data-stale={stale}
        disabled={find.isPending}
        title={t("locate")}
        onClick={() => find.mutate(undefined, { onSuccess: locate })}
      >
        {stale ? <History size={14} /> : <Orbit size={14} />}
        {label}
      </button>
      {find.isError && <span role="alert">{t("error")}</span>}
    </>
  );
}

export function useRecallSource(team: TeamDetail, token: string, locate: LocateLesson) {
  const { t } = useTranslation("team", { keyPrefix: "chatRecall" });
  const { report, enabled, error } = useChatRecall(
    team,
    token,
    team.messages.some((m) => m.knowledgeMode === "summary"),
  );
  const link = useReviewLinks(
    { team, token },
    !!report?.uses.some((u) => u.review && "receipt" in u.review && u.review.receipt),
  );
  const byReply = useMemo(
    () => new Map(report?.references.map((ref) => [ref.messageId, ref])),
    [report],
  );
  return (message: TeamMessage, parent?: TeamMessage) => {
    if (message.authorKind !== "agent") return;
    const source = byReply.get(message.id);
    if (source)
      return (
        <>
          <Source {...{ source, team, token, locate }} />
          {link(message.id)}
          <ReaskAction team={team} token={token} uses={report?.uses} replyId={message.id} />
        </>
      );
    if (!report && enabled && parent?.knowledgeMode === "summary")
      return <span className="recall-note">{t(error ? "error" : "checking")}</span>;
  };
}
