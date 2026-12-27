import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  TeamChatReaskReviewReceipt,
  TeamChatReviewReason,
  type TeamChatReaskReview,
  type TeamChatReaskReviewInput,
  type TeamChatRecallUse,
  type TeamDetail,
} from "@agentdesk/shared";
import { teamRequest } from "../team-api";
import { ReviewBadge } from "./ReviewBadge";
import { ReviewBar } from "./ReviewBar";
import "./review.css";

type Decision = TeamChatReaskReviewInput["decision"];

export function ReviewStatus({ review }: { review: TeamChatReaskReview }) {
  const { t } = useTranslation("team", { keyPrefix: "chatReaskReview" });
  if (review.state === "history") {
    const label = review.receipt
      ? [t("history"), t(review.receipt.decision.outcome)].join(" · ")
      : t("past");
    return <ReviewBadge state="history" label={label} />;
  }
  const state = review.state === "recorded" ? review.receipt.decision.outcome : review.state;
  return <ReviewBadge state={state} label={t(state)} />;
}

interface Props {
  team: TeamDetail;
  token: string;
  root: TeamChatRecallUse;
  result: TeamChatRecallUse;
}

export function ReaskReview(props: Props) {
  const { result } = props;
  const { t, i18n } = useTranslation("team", { keyPrefix: "chatReaskReview" });
  const review = result.review;
  if (!review || !result.replyId) return null;
  if (review.state === "pending" && result.validity === "current")
    return <PendingReview {...props} replyId={result.replyId} />;
  const receipt = "receipt" in review ? review.receipt : undefined;
  const decision = receipt?.decision;
  return (
    <div className="review-summary" role="status" data-testid="review-result">
      <ReviewStatus review={review} />
      {decision?.outcome === "unresolved" && <strong>{t(`reasons.${decision.reason}`)}</strong>}
      {receipt && (
        <time dateTime={receipt.reviewedAt}>
          {t("stamp", {
            agent: result.agent,
            version: result.version,
            time: new Date(receipt.reviewedAt).toLocaleString(i18n.language),
          })}
        </time>
      )}
    </div>
  );
}

function PendingReview({ team, token, root, result, replyId }: Props & { replyId: string }) {
  const { t } = useTranslation("team", { keyPrefix: "chatReaskReview" });
  const [reason, setReason] = useState("");
  const [decision, setDecision] = useState<Decision>();
  const client = useQueryClient();
  const roomId = team.room.id;
  const me = team.me.id;
  const send = useMutation({
    retry: false,
    gcTime: 0,
    networkMode: "always",
    mutationFn: async (choice: Decision) => {
      const input: TeamChatReaskReviewInput = {
        roomId,
        entryId: root.entryId,
        messageId: root.messageId,
        connectionId: root.connectionId,
        version: root.version,
        expectedVersion: result.version,
        questionId: result.messageId,
        replyId,
        decision: choice,
      };
      const receipt = TeamChatReaskReviewReceipt.parse(
        await teamRequest<unknown>(
          "/chat/recall/reask/review",
          token,
          input,
          AbortSignal.timeout(12000),
        ),
      );
      if (
        receipt.reviewerId !== me ||
        receipt.roomId !== roomId ||
        receipt.messageId !== root.messageId ||
        receipt.questionId !== result.messageId ||
        receipt.replyId !== replyId ||
        receipt.connectionId !== root.connectionId ||
        receipt.entryId !== root.entryId ||
        receipt.version !== root.version ||
        receipt.expectedVersion !== result.version ||
        receipt.decision.outcome !== choice.outcome ||
        (receipt.decision.outcome === "unresolved" &&
          choice.outcome === "unresolved" &&
          receipt.decision.reason !== choice.reason)
      )
        throw Error("REASK_REVIEW_SCOPE");
    },
    onSettled: () => client.invalidateQueries({ queryKey: ["team", roomId, me, "chat-recall"] }),
  });
  if (!decision)
    return (
      <ReviewBar
        title={t("title")}
        hint={t("hint")}
        yes={t("resolved")}
        no={t("unresolved")}
        reason={t("reason")}
        choices={TeamChatReviewReason.options.map((value) => ({
          value,
          label: t(`reasons.${value}`),
        }))}
        value={reason}
        busy={send.isPending}
        change={setReason}
        submit={(ok) =>
          setDecision(
            ok
              ? { outcome: "resolved" }
              : { outcome: "unresolved", reason: TeamChatReviewReason.parse(reason) },
          )
        }
      />
    );
  return (
    <section className="review-confirm" aria-busy={send.isPending}>
      <div>
        <strong>
          {[
            t(decision.outcome),
            ...(decision.outcome === "unresolved" ? [t(`reasons.${decision.reason}`)] : []),
          ].join(" · ")}
        </strong>
        <p>{t("warning")}</p>
        {send.isError && <p role="alert">{t("error")}</p>}
      </div>
      <button
        type="button"
        disabled={send.isPending}
        onClick={() => {
          send.reset();
          setDecision(undefined);
        }}
      >
        {t("back")}
      </button>
      <button
        type="button"
        className="review-yes"
        data-testid="review-submit"
        disabled={send.isPending}
        onClick={() => send.mutate(decision)}
      >
        {t(send.isPending ? "saving" : "confirm")}
      </button>
    </section>
  );
}
