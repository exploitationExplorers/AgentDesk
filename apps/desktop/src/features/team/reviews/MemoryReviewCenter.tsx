import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowLeft, BookOpenCheck, Check, History } from "lucide-react";
import { Drawer } from "@agentdesk/ui";
import {
  teamCan,
  TeamReviewQueue,
  TeamReviewDetail,
  type TeamReviewDecision,
  type TeamReviewItem,
  type TeamDetail,
} from "@agentdesk/shared";
import { teamRequest } from "../team-api";
import { ReviewCard, ReviewPanel } from "./ReviewViews";
import "./memory-reviews.css";

type Props = { team: TeamDetail; token: string };
const path = "/memory/reviews";
const useLabels = () => useTranslation("team", { keyPrefix: "memoryReview" }).t;
const scope = (team: TeamDetail) => [
  "team",
  team.room.id,
  team.me.id,
  team.room.access?.revision ?? 0,
  "memory-reviews",
];
function check(team: TeamDetail, value: TeamReviewQueue | TeamReviewDetail) {
  if (
    value.roomId !== team.room.id ||
    value.memberId !== team.me.id ||
    value.accessRevision !== (team.room.access?.revision ?? 0)
  )
    throw Error("TEAM_REVIEW_SCOPE");
}
function useQueue({ team, token }: Props, enabled: boolean) {
  const query = useQuery({
    queryKey: scope(team),
    enabled: enabled && teamCan(team.room, team.me, "knowledge"),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    networkMode: "always",
    refetchInterval: 4000,
    queryFn: async ({ signal }) => {
      const result = TeamReviewQueue.parse(
        await teamRequest<unknown>(
          path,
          token,
          undefined,
          AbortSignal.any([signal, AbortSignal.timeout(9000)]),
        ),
      );
      check(team, result);
      return result.items;
    },
  });
  return {
    items: query.isEnabled && query.isSuccess && query.isFetchedAfterMount ? query.data : undefined,
    error: query.isError,
  };
}

type Selection = Pick<TeamReviewItem, "entryId" | "proposal">;
const id = (item: Selection) => item.entryId + "/" + item.proposal;
function ReviewDetail({ team, token, item, back }: { item: Selection; back: () => void } & Props) {
  const t = useLabels();
  const client = useQueryClient();
  const target = path + "/" + id(item);
  const parse = (value: unknown) => {
    const detail = TeamReviewDetail.parse(value);
    check(team, detail);
    if (id(item) !== id(detail)) throw Error("TEAM_REVIEW_SCOPE");
    return detail;
  };
  const key = [...scope(team), id(item)];
  const read = useQuery({
    queryKey: key,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    networkMode: "always",
    refetchInterval: 2500,
    queryFn: async ({ signal }) =>
      parse(
        await teamRequest<unknown>(
          target,
          token,
          undefined,
          AbortSignal.any([signal, AbortSignal.timeout(9000)]),
        ),
      ),
  });
  const decision = useMutation({
    retry: false,
    gcTime: 0,
    networkMode: "always",
    mutationFn: async (input: TeamReviewDecision) =>
      parse(await teamRequest<unknown>(target, token, input, AbortSignal.timeout(12000))),
    onSuccess: async (value) => {
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, value);
    },
    onSettled: () => client.invalidateQueries({ queryKey: ["team", team.room.id, team.me.id] }),
  });
  const data = read.isSuccess && read.isFetchedAfterMount ? read.data : undefined;
  const [confirm, setConfirm] = useState<TeamReviewDecision>();
  const pending =
    confirm &&
    data &&
    confirm.expectedSequence === data.sequence &&
    confirm.accessRevision === data.accessRevision
      ? confirm
      : undefined;
  return (
    <>
      <button type="button" className="mr-back" onClick={back}>
        <ArrowLeft size={16} />
        {t("back")}
      </button>
      {read.isError ? (
        <p role="alert">{t("stale")}</p>
      ) : !data ? (
        <p role="status">{t("loading")}</p>
      ) : (
        <>
          {decision.isError && <p role="alert">{t("stale")}</p>}
          {data.draft ? (
            <fieldset disabled={decision.isPending || !!pending}>
              <ReviewPanel
                key={data.sequence + "-" + data.action}
                detail={data}
                busy={decision.isPending}
                decide={(action, reason) => {
                  const input = {
                    action,
                    reason: reason.trim(),
                    requestId: crypto.randomUUID(),
                    roomId: data.roomId,
                    memberId: data.memberId,
                    accessRevision: data.accessRevision,
                    entryId: data.entryId,
                    proposal: data.proposal,
                    expectedVersion: data.version,
                    expectedSequence: data.sequence,
                  };
                  if (!input.reason) return;
                  if (action === "review") decision.mutate(input);
                  else setConfirm(input);
                }}
              />
            </fieldset>
          ) : (
            <div className="mr-summary">
              <span className="mr-stage">{t(`stage.${data.stage}`)}</span>
              <h3>{data.title}</h3>
              {data.resultVersion && <p>{t("published", { version: data.resultVersion })}</p>}
              {data.reason && <p>{data.reason}</p>}
              {data.canReject && (
                <button
                  className="mr-primary"
                  onClick={() =>
                    setConfirm({
                      action: "reject",
                      reason: t("expiredReason"),
                      requestId: crypto.randomUUID(),
                      roomId: data.roomId,
                      memberId: data.memberId,
                      accessRevision: data.accessRevision,
                      entryId: data.entryId,
                      proposal: data.proposal,
                      expectedVersion: data.version,
                      expectedSequence: data.sequence,
                    })
                  }
                >
                  {t("reject")}
                </button>
              )}
            </div>
          )}
          {pending && (
            <div role="alert" className="mr-confirm">
              <p>{t(pending.action === "approve" ? "confirmApprove" : "confirmReject")}</p>
              <div className="mr-actions">
                <button type="button" onClick={() => setConfirm(undefined)}>
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  className="mr-primary"
                  onClick={() => {
                    setConfirm(undefined);
                    decision.mutate(pending);
                  }}
                >
                  <Check size={15} />
                  {t("confirm")}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}

function waiting(item: TeamReviewItem) {
  return item.action !== "none" || item.canReject;
}
export function MemoryReviewCenter(props: Props) {
  const { team } = props;
  const t = useLabels();
  const { items, error } = useQueue(props, true);
  const [open, setOpen] = useState(false);
  const [selection, select] = useState<Selection>();
  const [history, toggle] = useState(false);
  const title = t(team.me.role === "owner" ? "title" : "mine");
  const close = useTranslation("team").t("page.close");
  const actionable = items?.filter((i) => i.action === "approve" || i.action === "review").length;
  const rows = items?.filter((i) => waiting(i) !== history);
  if (!teamCan(team.room, team.me, "knowledge")) return null;
  return (
    <>
      <button
        type="button"
        className="btn-ghost mr-trigger"
        aria-haspopup="dialog"
        aria-label={title}
        onClick={() => {
          toggle(false);
          select(undefined);
          setOpen(true);
        }}
      >
        <BookOpenCheck size={16} />
        {title}
        {actionable !== undefined && <span>{actionable}</span>}
      </button>
      {open && (
        <Drawer open title={title} width={660} onOpenChange={setOpen} closeLabel={close}>
          <div className="memory-review">
            {selection ? (
              <ReviewDetail {...props} item={selection} back={() => select(undefined)} />
            ) : (
              <>
                <div className="mr-tabs">
                  <button aria-pressed={!history} onClick={() => toggle(false)}>
                    {t("active")}
                  </button>
                  <button aria-pressed={history} onClick={() => toggle(true)}>
                    <History size={14} />
                    {t("history")}
                  </button>
                </div>
                <p>{t(team.me.role === "owner" ? "ownerHint" : "memberHint")}</p>
                {error ? (
                  <p role="alert">{t("stale")}</p>
                ) : !rows ? (
                  <p role="status">{t("loading")}</p>
                ) : !rows.length ? (
                  <p>{t("empty")}</p>
                ) : (
                  rows.map((row) => (
                    <ReviewCard
                      key={id(row)}
                      item={row}
                      open={() => select({ entryId: row.entryId, proposal: row.proposal })}
                    />
                  ))
                )}
              </>
            )}
          </div>
        </Drawer>
      )}
    </>
  );
}
export function useReviewLinks(props: Props, enabled: boolean) {
  const { items } = useQueue(props, enabled && props.team.me.role === "owner");
  const links = new Map(items?.filter((i) => i.replyId).map((i) => [i.replyId, i]));
  return (replyId: string, inline = false) => {
    const item = links.get(replyId);
    return item ? <ReviewLink key={id(item)} {...props} item={item} inline={inline} /> : null;
  };
}
function ReviewLink({ item, inline, ...props }: Props & { item: TeamReviewItem; inline: boolean }) {
  const [open, setOpen] = useState(false);
  const t = useLabels();
  const close = useTranslation("team").t("page.close");
  const detail = (
    <div className="memory-review">
      <ReviewDetail {...props} item={item} back={() => setOpen(false)} />
    </div>
  );
  return (
    <>
      {!open || !inline ? (
        <span className="memory-review mr-link">
          <ReviewCard compact item={item} open={() => setOpen(true)} />
        </span>
      ) : (
        detail
      )}
      {open && !inline && (
        <Drawer open width={660} title={t("title")} closeLabel={close} onOpenChange={setOpen}>
          {detail}
        </Drawer>
      )}
    </>
  );
}
