import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  TeamOperationPage,
  TeamOrderPreviewDetail,
  teamWorkStage,
  workText,
  isWorkContent,
  type TeamDetail,
  type TeamWorkItem,
  type TeamWorkDecision,
  type TeamWorkBoard,
  type TeamOperationAction,
} from "@agentdesk/shared";
import { teamRequest } from "../team-api";
import { brandRankError } from "../command/brand-rank-error";
import { TeamOperationCard } from "../TeamOperationCard";
import { WorkPickup } from "./WorkDispatch";
import { WorkManuscript } from "./WorkManuscript";
import { WorkHint } from "./WorkForm";

type Props = {
  item: TeamWorkItem;
  team: TeamDetail;
  token: string;
  busy: boolean;
  board: TeamWorkBoard;
  act: (d: TeamWorkDecision) => void;
  sync: () => Promise<void>;
  openSop: (id: string) => void;
};

function RankLookup({ token, item }: { token: string; item: TeamWorkItem }) {
  const { t } = useTranslation("team");
  const query = useQuery({
    queryKey: ["team", item.roomId, item.memberId, "work-rank-preview", item.id, item.revision],
    enabled: false,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      if (item.job.kind !== "rank") throw Error();
      const { instruction } = item.job;
      const order = TeamOrderPreviewDetail.parse(
        await teamRequest("/operations/rank-preview", token, { instruction }, signal),
      );
      if (
        order.environment !== "test" ||
        order.rank?.instruction !== instruction ||
        order.rank.position !== order.afterPosition
      )
        throw Error();
      return order;
    },
  });
  const { data: order } = query;
  return (
    <>
      <button
        className="ops-solid"
        disabled={query.isFetching}
        onClick={() => void query.refetch()}
      >
        {t("work.lookup")}
      </button>
      {query.isError ? (
        <p role="alert" className="ops-failure">
          {t(brandRankError(query.error))}
        </p>
      ) : (
        order &&
        !query.isFetching && (
          <div role="status" className="ops-copy">
            <strong>
              {order.target.name} · #{order.beforePosition} → #{order.afterPosition}
            </strong>
            <p>
              {t("operations.order.valueChange", {
                field: order.orderField,
                before: order.beforeValue,
                after: order.afterValue,
              })}
            </p>
            <p>
              {t("operations.order.anchorSummary", {
                name: order.anchor.name,
                position: order.anchor.position,
                field: order.orderField,
                value: order.anchor.orderValue,
              })}
            </p>
            <small>
              {t("brand.scope", { name: order.connectorName, total: order.target.totalCount })}
            </small>
          </div>
        )
      )}
    </>
  );
}
function Operation({
  id,
  team,
  token,
  sync,
}: Pick<Props, "team" | "token" | "sync"> & { id: string }) {
  const { t } = useTranslation("team", { keyPrefix: "work" });
  const query = useQuery({
    queryKey: [
      "team",
      team.room.id,
      team.me.id,
      "work-detail",
      team.room.access?.revision ?? 0,
      id,
    ],
    gcTime: 0,
    retry: false,
    refetchInterval: 4000,
    queryFn: async ({ signal }) => {
      const page = TeamOperationPage.parse(
        await teamRequest("/operations?operationId=" + id, token, undefined, signal),
      );
      const op = page.items.find((i) => i.id === id);
      if (!op || op.sourceMessageId || op.preview.restoresOperationId) throw Error();
      return op;
    },
  });
  const mutation = useMutation({
    mutationFn: (action: TeamOperationAction["action"]) =>
      teamRequest("/operations/" + id + "/action", token, { action }),
    retry: false,
    onSettled: async () => {
      await Promise.all([query.refetch(), sync()]);
    },
  });
  if (query.isError) return <p role="alert">{t("fail")}</p>;
  if (!query.data) return <p role="status">{t("load")}</p>;
  return (
    <div className="team-page">
      {mutation.isError && (
        <p className="ops-failure" role="alert">
          {t("fail")}
        </p>
      )}
      <TeamOperationCard
        detail={team}
        operation={query.data}
        busy={mutation.isPending}
        act={(action) => mutation.mutate(action)}
        onLocateSource={() => undefined}
      />
    </div>
  );
}
export function WorkReview({ item, board, team, token, act, busy, openSop, sync }: Props) {
  const { t, i18n } = useTranslation("team", { keyPrefix: "work" });
  const { job, revision, status } = item;
  const [draft, write] = useState(item.draft ?? "");
  const [playbook, pick] = useState("");
  const mine = item.memberId === team.me.id;
  const author = team.members.find((m) => m.id === item.memberId);
  const connection = author?.connections?.find((c) => c.id === item.connectionId);
  const stage = teamWorkStage(item);
  const content = isWorkContent(job);
  const canDraft = mine && content && (status === "requested" || status === "returned");
  const check = job.kind === "inspection";
  const selected = playbook || (board.playbooks.length === 1 ? board.playbooks[0]?.id : undefined);
  const canPrepare =
    job.kind === "image" ? board.image : check ? !!selected : board.rank === "ready";
  return (
    <div className="ops-fields">
      <div className="ops-toolbar">
        <h3>{t(`kind.${job.kind}`)}</h3>
        <span role="status" className="ops-pill">
          {t(`status.${stage}`)}
        </span>
      </div>
      <p>
        {t("actor")} · {author?.name ?? item.memberId.slice(0, 8)} · {t(item.origin)}{" "}
        {connection && " / " + connection.name} ·{" "}
        {new Date(item.updatedAt).toLocaleString(i18n.language)}
      </p>
      <div className="ops-copy">
        {workText(job)}
        {job.kind === "image" && <div>{job.value}</div>}
      </div>
      <WorkPickup item={item} board={board} />
      {status === "blocked" && (
        <p role="alert" className="ops-failure">
          {t("closed")}
        </p>
      )}
      {item.reviewerId && status !== "review" && (
        <p>
          {t("reviewer")} ·{" "}
          {team.members.find((m) => m.id === item.reviewerId)?.name ?? item.reviewerId.slice(0, 8)}
        </p>
      )}
      {item.reason && status !== "review" && (
        <p className="ops-hint">
          {t("reason")} · {item.reason}
        </p>
      )}
      {item.scheduledFor && (
        <strong>
          {t("time")} · {new Date(item.scheduledFor).toLocaleString(i18n.language)}
        </strong>
      )}
      {content && item.draft && !canDraft && status !== "blocked" && status !== "cancelled" && (
        <WorkManuscript {...{ item, team, token, act, busy }} />
      )}
      {status !== "blocked" && item.operationId && (
        <Operation id={item.operationId} {...{ team, token, sync }} />
      )}
      {item.runId && (
        <button className="ops-solid" onClick={() => openSop(item.runId!)}>
          {t("go")}
        </button>
      )}
      <fieldset className="ops-fields" disabled={busy}>
        {!content && status === "requested" && (
          <>
            <WorkHint kind={job.kind} board={board} />
            {mine && check && !!board.playbooks.length && (
              <label>
                {t("book")}
                <select value={selected ?? ""} onChange={(e) => pick(e.target.value)}>
                  <option value="">{t("book")}</option>
                  {board.playbooks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {job.kind === "rank" && board.rank === "preview" ? (
              <RankLookup key={team.me.id} item={item} token={token} />
            ) : (
              mine && (
                <button
                  className="ops-solid"
                  disabled={!canPrepare}
                  onClick={() =>
                    act({ action: "prepare", revision, playbookId: check ? selected : undefined })
                  }
                >
                  {t(check ? "start" : "prepare")}
                </button>
              )
            )}
          </>
        )}
        {canDraft && (
          <>
            <label>
              {t("draft")}
              <textarea
                value={draft}
                rows={6}
                maxLength={3600}
                onChange={(e) => write(e.target.value)}
              />
            </label>
            <button
              className="ops-solid"
              disabled={!draft.trim()}
              onClick={() => act({ action: "draft", revision, draft })}
            >
              {t("send")}
            </button>
          </>
        )}
        {!item.operationId &&
          !item.runId &&
          !(content && (status === "scheduled" || status === "approved")) &&
          status !== "cancelled" &&
          status !== "finished" && (
            <button onClick={() => act({ action: "cancel", revision })}>{t("cancel")}</button>
          )}
      </fieldset>
    </div>
  );
}
