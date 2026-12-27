import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { GitCompareArrows, RefreshCw } from "lucide-react";
import {
  TeamChatReaskReceipt,
  type TeamChatRecallUse,
  type TeamChatReaskInput,
  type TeamDetail,
} from "@agentdesk/shared";
import { teamRequest } from "../team-api";
import { ReaskReview, ReviewStatus } from "./ReaskReview";
import { ReaskPanel } from "./ReaskPanel";
import { ReaskDiff } from "./ReaskDiff";
import { changedWords } from "./reask-diff";
import "./reask.css";

interface Props {
  team: TeamDetail;
  token: string;
  uses?: TeamChatRecallUse[];
  replyId: string;
}

export function ReaskAction({ team, token, uses, replyId }: Props) {
  const { t } = useTranslation("team", { keyPrefix: "chatReask" });
  const [opened, setOpened] = useState<string>();
  if (team.me.role !== "owner" || !uses?.length) return null;
  const row = uses.find((u) => u.replyId === replyId);
  if (!row) return null;
  const root = row.reaskOf ? uses.find((u) => u.messageId === row.reaskOf) : row;
  if (!root?.replyId || root.reaskOf || root.validity === "current") return null;
  const result = row.reaskOf
    ? row
    : uses.find((u) => u.reaskOf === root.messageId && u.version === root.currentVersion);
  const old = team.messages.find((m) => m.id === root.replyId);
  const question = team.messages.find((m) => m.id === root.messageId);
  if (!question || !old) return null;
  if (result && !result.replyId) {
    const label =
      result.status === "cancelled" ? "stopped" : result.status === "failed" ? "failed" : "waiting";
    return (
      <span role="status" className="reask-state">
        {t(label)}
      </span>
    );
  }
  const answer = result && team.messages.find((m) => m.id === result.replyId);
  if (!answer && (result || root.validity !== "superseded" || root.canReask === undefined))
    return null;
  if (!answer && !root.canReask) return <span className="reask-state">{t("offline")}</span>;
  const target = result?.version ?? root.currentVersion;
  const key = [
    team.room.id,
    team.me.id,
    root.messageId,
    target,
    result?.messageId,
    root.validity,
  ].join("/");
  return (
    <>
      <button
        type="button"
        className="reask-action"
        data-testid={answer ? "reask-compare" : "reask-open"}
        data-seq={root.seq}
        onClick={() => setOpened(key)}
      >
        {answer ? <GitCompareArrows size={14} /> : <RefreshCw size={14} />}
        {t(answer ? "compare" : "open")}
      </button>
      {answer && result?.review && <ReviewStatus review={result.review} />}
      {opened === key && (
        <ReaskDialog
          team={team}
          token={token}
          source={root}
          target={target}
          question={question.content}
          comparison={
            answer && result
              ? {
                  result,
                  before: old.content,
                  after: answer.content,
                  active: result?.validity === "current",
                }
              : undefined
          }
          close={() => setOpened(undefined)}
        />
      )}
    </>
  );
}

interface DialogProps extends Pick<Props, "team" | "token"> {
  source: TeamChatRecallUse;
  target: number;
  question: string;
  comparison?: { result: TeamChatRecallUse; before: string; after: string; active: boolean };
  close: () => void;
}
function ReaskDialog({ team, token, source, target, question, comparison, close }: DialogProps) {
  const { t } = useTranslation("team", { keyPrefix: "chatReask" });
  const dialog = useRef<HTMLDialogElement>(null);
  const client = useQueryClient();
  const roomId = team.room.id;
  const { entryId, messageId, connectionId, version } = source;
  const send = useMutation({
    gcTime: 0,
    retry: false,
    networkMode: "always",
    mutationFn: async () => {
      const input: TeamChatReaskInput = {
        roomId,
        entryId,
        messageId,
        connectionId,
        version,
        expectedVersion: target,
      };
      const data = TeamChatReaskReceipt.parse(
        await teamRequest<unknown>("/chat/recall/reask", token, input, AbortSignal.timeout(12000)),
      );
      if (
        data.roomId !== roomId ||
        data.messageId !== messageId ||
        data.entryId !== entryId ||
        data.connectionId !== connectionId ||
        data.version !== version ||
        data.expectedVersion !== target
      )
        throw Error("REASK_SCOPE");
    },
    onSuccess: close,
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: ["team", roomId, team.me.id] });
    },
  });
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  const diff =
    comparison &&
    changedWords(comparison.before, comparison.after).map((parts) =>
      parts.map(({ text, changed }, i) => (changed ? <mark key={i}>{text}</mark> : text)),
    );
  const title = t(comparison ? "diff" : "title");
  return (
    <dialog
      ref={dialog}
      className="reask-dialog"
      aria-label={title}
      onCancel={close}
      data-testid="reask-dialog"
    >
      <ReaskPanel
        title={title}
        close={close}
        closeLabel={t("close")}
        versions={`V${version} → V${target}`}
        agent={t("scope", { agent: source.agent, id: connectionId.slice(0, 8) })}
        notice={
          comparison
            ? t(
                !comparison.active
                  ? "history"
                  : comparison.before === comparison.after
                    ? "same"
                    : "diffNote",
              )
            : t("note")
        }
      >
        <div className="reask-question">
          <strong>{t("question", { seq: source.seq })}</strong>
          <p>{question}</p>
        </div>
        {diff && comparison ? (
          <>
            <ReaskDiff
              before={t("before", { version })}
              after={t("after", { version: target })}
              left={diff[0]}
              right={diff[1]}
            />
            <ReaskReview
              key={comparison.result.messageId}
              team={team}
              token={token}
              root={source}
              result={comparison.result}
            />
          </>
        ) : (
          <>
            {send.isError && <p role="alert">{t("error")}</p>}
            <button
              className="reask-action"
              type="button"
              data-testid="reask-submit"
              disabled={send.isPending}
              onClick={() => send.mutate()}
            >
              <RefreshCw size={15} />
              {t(send.isPending ? "sending" : "submit")}
            </button>
          </>
        )}
      </ReaskPanel>
    </dialog>
  );
}
