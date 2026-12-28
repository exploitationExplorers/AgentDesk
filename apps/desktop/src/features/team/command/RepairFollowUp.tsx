import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  GitCompareArrows,
  History,
  NotebookPen,
  ShieldCheck,
} from "lucide-react";
import {
  TeamChatReviewReason,
  TeamRepairDetail,
  TeamRepairHistory,
  teamRepairLimit,
  type TeamRepairAction,
  type TeamRepairRound,
} from "@agentdesk/shared";
import { teamRequest } from "../team-api";
import { changedWords } from "../recall/reask-diff";
import "./repair-follow-up.css";

type Props = {
  roomId: string;
  token: string;
  review: React.ReactNode;
  scope: readonly unknown[];
  replyId: string;
  back: () => void;
  select: (id: string) => void;
  source: () => void;
  changed: () => void;
};
const endpoint = "/memory/repairs";
const useLabels = () => useTranslation("team", { keyPrefix: "repairs" }).t;
function Evidence({ before, item }: { before: string; item: TeamRepairRound }) {
  const t = useLabels();
  const { t: reason } = useTranslation("team", { keyPrefix: "chatReaskReview.reasons" });
  const diff = item.draft && changedWords(before, item.draft.content);
  return (
    <div className="rf-evidence">
      {diff && (
        <div className="rf-diff">
          {diff.map((segments, index) => (
            <div key={index}>
              <strong>{index ? t("draft") : t("original")}</strong>
              <p>
                {segments.map((part, i) =>
                  part.changed ? <mark key={i}>{part.text}</mark> : part.text,
                )}
              </p>
            </div>
          ))}
        </div>
      )}
      {item.opinion && (
        <section className="rf-opinion">
          <strong>
            <ShieldCheck size={16} />
            {item.reviewer.name} · {t("opinion")}
            <span>{item.verdict === "pass" ? t("passed") : t("revise")}</span>
          </strong>
          <p>{item.opinion.content}</p>
        </section>
      )}
      {item.returned && (
        <p>
          {t("returned")} · {reason(item.returned)}
        </p>
      )}
    </div>
  );
}

type Fields = TeamRepairAction extends infer T
  ? T extends TeamRepairAction
    ? Omit<T, "roomId" | "replyId" | "version">
    : never
  : never;
function Steps({ data, submit }: { data: TeamRepairDetail; submit: (fields: Fields) => void }) {
  const t = useLabels();
  const { t: reason } = useTranslation("team", { keyPrefix: "chatReaskReview.reasons" });
  const [reviewer, setReviewer] = useState("");
  const [issue, setIssue] = useState<TeamChatReviewReason>("insufficientEvidence");
  const last = data.rounds.at(-1);
  const chosen =
    data.reviewers.find((r) => r.id === reviewer) ?? (!reviewer ? data.reviewers[0] : undefined);
  if (!last || last.status === "returned" || last.status === "stopped") {
    if (data.rounds.length >= teamRepairLimit) return <p>{t("capped")}</p>;
    if (!data.canStart || !data.reviewers.length) return <p>{t("unavailable")}</p>;
    return (
      <>
        <p>{t("intro")}</p>
        <div className="rf-actions">
          <label>
            {t("select")}
            <select value={chosen?.id ?? ""} onChange={(e) => setReviewer(e.target.value)}>
              {!chosen && <option value="">{t("select")}</option>}
              {data.reviewers.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} · {r.id.slice(0, 6)}
                </option>
              ))}
            </select>
          </label>
          <button
            className="rf-major"
            disabled={!chosen}
            onClick={() =>
              chosen &&
              submit({ action: "start", reviewerId: chosen.id, round: data.rounds.length + 1 })
            }
          >
            {t("start")}
            <ChevronRight size={16} />
          </button>
        </div>
      </>
    );
  }
  const draftId = last.draft?.id;
  const opinionId = last.opinion?.id;
  const round = last.round;
  if (data.closed && (!draftId || !opinionId)) return <p role="alert">{t("locked")}</p>;
  if (!draftId || last.status === "reviewing")
    return (
      <p role="status" className="rf-wait">
        {t("waiting")}
      </p>
    );
  if (!opinionId)
    return (
      <div className="rf-actions">
        <p>{data.canReview ? t("reviewHint") : t("unavailable")}</p>
        <button
          className="rf-major"
          disabled={!data.canReview}
          onClick={() => submit({ action: "review", draftId, round })}
        >
          {t("send")}
        </button>
      </div>
    );
  const binding = { round, draftId, opinionId };
  if (data.closed)
    return (
      <MemoryUpdate
        data={data}
        propose={(content, expectedSequence) =>
          submit({ ...binding, action: "propose", expectedSequence, content })
        }
      />
    );
  return (
    <>
      {last.verdict === "pass" ? <p>{t("saveHint")}</p> : <p role="alert">{t("blocked")}</p>}
      <div className="rf-actions">
        <label>
          {t("reason")}
          <select
            value={issue}
            onChange={(e) => setIssue(TeamChatReviewReason.parse(e.target.value))}
          >
            {TeamChatReviewReason.options.map((code) => (
              <option key={code} value={code}>
                {reason(code)}
              </option>
            ))}
          </select>
        </label>
        <button
          className="rf-minor"
          onClick={() => submit({ ...binding, action: "return", reason: issue })}
        >
          {t("reject")}
        </button>
        <button
          className="rf-major"
          disabled={last.verdict !== "pass"}
          onClick={() => submit({ ...binding, action: "accept" })}
        >
          <Check size={16} />
          {t("accept")}
        </button>
      </div>
    </>
  );
}

function MemoryUpdate({
  data,
  propose,
}: {
  data: TeamRepairDetail;
  propose: (text: string, sequence: number) => void;
}) {
  const t = useLabels();
  const [text, setText] = useState<string>();
  const memory = data.memory;
  return (
    <div className="rf-memory">
      <strong>
        <Check size={16} />
        {t("accepted")}
      </strong>
      {data.submittedAt ? (
        <p role="status">{t("submitted")}</p>
      ) : !memory ? (
        <p>{t("locked")}</p>
      ) : memory.pending ? (
        <p>{t("pending")}</p>
      ) : (
        <details>
          <summary>
            <NotebookPen size={16} />
            {t("memory")}
          </summary>
          <p>{t("hint")}</p>
          <details>
            <summary>{t("current")}</summary>
            <p>{memory.content}</p>
          </details>
          <label>
            {t("edit")}
            <textarea
              rows={4}
              maxLength={4000}
              value={text ?? memory.content}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <button
            className="rf-major"
            disabled={!text?.trim() || text.trim() === memory.content}
            onClick={() => text && propose(text, memory.sequence)}
          >
            {t("submit")}
          </button>
        </details>
      )}
    </div>
  );
}

export function RepairFollowUp(p: Props) {
  const t = useLabels();
  const { t: reason } = useTranslation("team", { keyPrefix: "chatReaskReview.reasons" });
  const client = useQueryClient();
  const history = p.replyId === "history";
  const path = history ? endpoint : endpoint + "/" + p.replyId;
  const key = [...p.scope, "repairs", p.replyId];
  const read = useQuery({
    queryKey: key,
    gcTime: 0,
    retry: false,
    refetchInterval: history ? 5000 : 3000,
    networkMode: "always",
    queryFn: async ({ signal }) => {
      const value = await teamRequest<unknown>(
        path,
        p.token,
        undefined,
        AbortSignal.any([signal, AbortSignal.timeout(9000)]),
      );
      const result = history ? TeamRepairHistory.parse(value) : TeamRepairDetail.parse(value);
      if (result.roomId !== p.roomId || ("replyId" in result && result.replyId !== p.replyId))
        throw new Error("TEAM_REPAIR_SCOPE");
      return result;
    },
  });
  const change = useMutation({
    retry: false,
    gcTime: 0,
    networkMode: "always",
    mutationFn: async (input: TeamRepairAction) => {
      const value = TeamRepairDetail.parse(
        await teamRequest<unknown>(path, p.token, input, AbortSignal.timeout(15000)),
      );
      if (value.roomId !== p.roomId || value.replyId !== p.replyId)
        throw new Error("TEAM_REPAIR_SCOPE");
    },
    onSettled: async () => {
      p.changed();
      await client.invalidateQueries({ queryKey: key });
    },
  });
  const data = read.isSuccess && read.isFetchedAfterMount ? read.data : undefined;
  const detail = data && "replyId" in data ? data : undefined;
  const last = detail?.rounds.at(-1);
  const stage = last?.status;
  return (
    <div className="repair-flow">
      <nav>
        <button onClick={p.back}>
          <ArrowLeft size={15} />
          {t("back")}
        </button>
        {detail && (
          <button onClick={p.source}>
            {t("source")}
            <ArrowUpRight size={15} />
          </button>
        )}
      </nav>
      {read.isError ? (
        <p role="alert">
          {t("conflict")} <button onClick={() => void read.refetch()}>{t("retry")}</button>
        </p>
      ) : !data ? (
        <p role="status">{t("busy")}</p>
      ) : null}
      {data &&
        "items" in data &&
        (!data.items.length ? (
          <p>{t("empty")}</p>
        ) : (
          data.items.map((item) => (
            <button key={item.replyId} className="rf-record" onClick={() => p.select(item.replyId)}>
              <History size={16} />
              {t("historyEntry", item)} · {item.replyId.slice(0, 6)}
              <span>{t(item.historical ? "historical" : item.closed ? "closed" : "active")}</span>
              <ChevronRight size={16} />
            </button>
          ))
        ))}
      {detail && (
        <>
          <div className="rf-head">
            <strong>
              <GitCompareArrows size={18} />
              {t("historyEntry", { agent: detail.agent, version: detail.version })}
            </strong>
            <span>
              {detail.historical
                ? t("historical")
                : stage
                  ? t(stage === "accepted" ? "acceptedStage" : stage)
                  : t("initial")}
            </span>
          </div>
          <p className="rf-question">{detail.question}</p>
          <div className="rf-tags">
            <span>{reason(detail.reason)}</span>
            <span>{last ? t("round", { round: last.round }) : t("limit")}</span>
            {last && (
              <span>
                {t("reviewer")} · {last.reviewer.name}
              </span>
            )}
          </div>
          {detail.submittedAt && p.review}
          {!last?.draft && (
            <div className="rf-original">
              <strong>{t("original")}</strong>
              <p>{detail.original}</p>
            </div>
          )}
          {detail.rounds.map((item, i) => {
            const panel = (
              <Evidence
                item={item}
                key={item.round}
                before={detail.rounds[i - 1]?.draft?.content ?? detail.original}
              />
            );
            return item === last ? (
              panel
            ) : (
              <details key={item.round}>
                <summary>
                  {t("round", { round: item.round })} · {t("previous")}
                </summary>
                {panel}
              </details>
            );
          })}
          {stage === "stopped" && <p role="alert">{t("stoppedHint")}</p>}
          {change.isError && <p role="alert">{t("conflict")}</p>}
          {!detail.historical && (
            <fieldset disabled={change.isPending} key={String(stage) + detail.memory?.sequence}>
              <Steps
                data={detail}
                submit={(fields) =>
                  change.mutate({
                    ...fields,
                    roomId: p.roomId,
                    replyId: p.replyId,
                    version: detail.version,
                  })
                }
              />
            </fieldset>
          )}
        </>
      )}
    </div>
  );
}
