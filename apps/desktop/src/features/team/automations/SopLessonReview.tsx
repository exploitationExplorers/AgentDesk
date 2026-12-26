import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  TeamSopLesson,
  type TeamDetail,
  type TeamSopRun,
  type TeamSopLessonReview,
} from "@agentdesk/shared";
import { useTranslation } from "react-i18next";
import { teamRequest } from "../team-api";
import { SopLessonPanel } from "./SopLessonPanel";
import { SopMemoryLink, type LocateLesson } from "./SopMemoryLink";
import "./sop-orbit.css";

export function SopLessonReview({
  team,
  token,
  run,
  locate,
}: {
  team: TeamDetail;
  token: string;
  run: TeamSopRun;
  locate: LocateLesson;
}) {
  const { t } = useTranslation("team", { keyPrefix: "automations.lessons" });
  const client = useQueryClient();
  const scope = ["team", team.room.id, team.me.id];
  const key = [...scope, team.room.access?.revision, "sop-lesson", run.id, run.revision];
  const send = async (input?: TeamSopLessonReview, signal?: AbortSignal) => {
    const item = TeamSopLesson.parse(
      await teamRequest<unknown>(`/automations/runs/${run.id}/lesson`, token, input, signal),
    );
    if (
      item.runId !== run.id ||
      item.revision !== run.revision ||
      item.receiptId !== run.receipts[2]?.id
    )
      throw new Error("TEAM_SOP_STALE");
    return item;
  };
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => send(undefined, signal),
    gcTime: 0,
    retry: false,
    refetchInterval: 8000,
  });
  const review = useMutation({
    retry: false,
    gcTime: 0,
    mutationFn: (input: TeamSopLessonReview) => send(input),
    onSuccess: (item) => client.setQueryData(key, item),
    onSettled: () => client.invalidateQueries({ queryKey: scope }),
  });
  if (query.isError) return <p role="alert">{t("error")}</p>;
  const item = query.data;
  if (!item) return null;
  const decide = (action: TeamSopLessonReview["action"]) => {
    if (
      review.isPending ||
      item.status !== "pending" ||
      (action === "dismiss" && !window.confirm(t("confirm")))
    )
      return;
    review.mutate({
      action,
      revision: item.revision,
      requestId: crypto.randomUUID(),
      receiptId: item.receiptId,
    });
  };
  return (
    <SopLessonPanel title={item.title} summary={item.content} status={t(item.status)}>
      {item.status === "pending" && (
        <>
          <p>{t("hint")}</p>
          <div className="p47-row">
            <button
              className="p47-primary"
              data-testid="sop-approve"
              disabled={review.isPending}
              onClick={() => decide("approve")}
            >
              {t("approve")}
            </button>
            <button
              className="p47-quiet"
              data-testid="sop-dismiss"
              disabled={review.isPending}
              onClick={() => decide("dismiss")}
            >
              {t("dismiss")}
            </button>
          </div>
        </>
      )}
      {item.status === "approved" && item.entryId && (
        <SopMemoryLink {...{ token, locate }} roomId={team.room.id} entryId={item.entryId} />
      )}
      {review.isError && item.status === "pending" && <p role="alert">{t("error")}</p>}
    </SopLessonPanel>
  );
}
