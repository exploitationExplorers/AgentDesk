import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { GitBranch, X } from "lucide-react";
import { Button } from "@agentdesk/ui";
import {
  TeamExperienceChange,
  TeamExperienceChanges,
  type TeamDetail,
  type TeamExperienceImpact,
} from "@agentdesk/shared";
import { teamRequest } from "./team-api";
import { ImpactTrail } from "./ImpactTrail";
import { ChatRecallImpact } from "./recall/ChatRecallImpact";
import { formatTeamMemoryTimestamp } from "./TeamMemoryEvidenceCard";
import "./experience-impact.css";

interface Props {
  team: TeamDetail;
  token: string;
  entryId?: string;
  seek?: (iso: string) => void;
  jump?: (messageId: string) => void;
  sourceLabel?: string;
}
const path = "/memory/experience/changes";
export function ExperienceImpactButton(props: Props) {
  const { t } = useTranslation("team");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        data-testid={
          props.sourceLabel
            ? "recall-source"
            : props.entryId
              ? "experience-impact"
              : "experience-log"
        }
        className={props.sourceLabel ? "recall-chip" : "tide-open"}
        data-stale={props.sourceLabel ? true : undefined}
        onClick={() => setOpen(true)}
      >
        <GitBranch size={14} />
        {props.sourceLabel ?? t(props.entryId ? "impact.open" : "impact.title")}
      </button>
      {open && <ExperienceDialog {...props} close={() => setOpen(false)} />}
    </>
  );
}

function ExperienceDialog({
  team,
  token,
  entryId,
  seek,
  jump,
  close,
}: Props & { close: () => void }) {
  const { t } = useTranslation("team");
  const surface = useRef<HTMLDialogElement>(null);
  const [selected, select] = useState(entryId);
  const [saved, save] = useState(false);
  const client = useQueryClient();
  const roomId = team.room.id;
  const prefix = ["team", roomId, team.me.id];
  const read = async (input?: TeamExperienceChange, signal?: AbortSignal) => {
    const data = TeamExperienceChanges.parse(
      await teamRequest<unknown>(path, token, input, signal),
    );
    if (
      data.roomId !== roomId ||
      data.items.some((i) => i.roomId !== roomId) ||
      (input && (data.items.length !== 1 || data.items[0]?.entryId !== input.entryId))
    )
      throw Error("TEAM_IMPACT_SCOPE");
    return data.items;
  };
  const log = useQuery({
    queryKey: [...prefix, "experience-impact", team.me.role, team.room.access?.revision],
    queryFn: ({ signal }) => read(undefined, signal),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: 4000,
    networkMode: "always",
  });
  const update = useMutation({
    gcTime: 0,
    retry: false,
    mutationFn: (input: TeamExperienceChange) => read(input),
    onSuccess: () => save(true),
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: prefix });
    },
  });
  useEffect(() => {
    const dialog = surface.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  const items = log.isSuccess && log.isFetchedAfterMount ? log.data : undefined;
  const item = selected ? items?.find((i) => i.entryId === selected) : items?.[0];
  const failed = update.isError || log.isError || !!(items && selected && !item);
  return (
    <dialog
      ref={surface}
      data-testid="experience-dialog"
      className="tide-dialog"
      aria-label={t("impact.title")}
      onCancel={close}
    >
      <header className="tide-heading">
        <h3>
          <GitBranch size={20} />
          {t("impact.title")}
        </h3>
        <button type="button" aria-label={t("impact.close")} onClick={close}>
          <X size={18} />
        </button>
      </header>
      {failed ? (
        <p role="alert">
          {t("impact.error")}{" "}
          <Button
            size="sm"
            onClick={() => {
              update.reset();
              void log.refetch();
            }}
          >
            {t("impact.refresh")}
          </Button>
        </p>
      ) : !item ? (
        <p role="status">{t(items ? "impact.empty" : "impact.loading")}</p>
      ) : (
        <>
          <select
            aria-label={t("impact.select")}
            disabled={update.isPending}
            value={item.entryId}
            onChange={(e) => {
              select(e.target.value);
              save(false);
            }}
          >
            {items?.map((i) => (
              <option value={i.entryId} key={i.entryId}>
                {i.title} · {t("impact.version", { version: i.version })} ·{" "}
                {t(i.pending ? "impact.pending" : `impact.${i.status}`)}
              </option>
            ))}
          </select>
          {saved && <p role="status">{t("impact.saved")}</p>}
          {team.me.role === "owner" && (
            <ChatRecallImpact
              team={team}
              token={token}
              entryId={item.entryId}
              jump={
                jump && !update.isPending
                  ? (id) => {
                      close();
                      jump(id);
                    }
                  : undefined
              }
            />
          )}
          <ImpactDetails
            key={item.entryId + ":" + item.sequence + ":" + item.status + ":" + team.me.role}
            item={item}
            team={team}
            busy={update.isPending}
            send={(value) => {
              save(false);
              update.mutate(value);
            }}
            seek={
              seek
                ? (iso) => {
                    close();
                    seek(iso);
                  }
                : undefined
            }
          />
        </>
      )}
    </dialog>
  );
}

type Action = TeamExperienceChange["action"];
function ImpactDetails({
  team,
  item,
  busy,
  send,
  seek,
}: {
  team: TeamDetail;
  item: TeamExperienceImpact;
  busy: boolean;
  send: (input: TeamExperienceChange) => void;
  seek?: Props["seek"];
}) {
  const { t, i18n } = useTranslation("team");
  const [reason, setReason] = useState("");
  const [content, setContent] = useState(item.content);
  const [confirm, setConfirm] = useState<Action>();
  const owner = team.me.role === "owner";
  const { pending, version, events, status } = item;
  const active = status === "active";
  const mine = pending?.authorId === team.me.id;
  const stamp = (at: string) => formatTeamMemoryTimestamp(at, i18n.language);
  const submit = (action: Action) => {
    const parsed = TeamExperienceChange.safeParse({
      roomId: team.room.id,
      entryId: item.entryId,
      expectedVersion: version,
      expectedSequence: item.sequence,
      requestId: crypto.randomUUID(),
      reason,
      action,
      ...(action === "propose" ? { content } : {}),
    });
    if (parsed.success) send(parsed.data);
  };
  const button = (action: Action, disabled = false) => (
    <Button
      type="button"
      size="sm"
      variant={action === "withdraw" ? "outline" : "primary"}
      data-testid={"experience-" + action}
      disabled={busy || !reason.trim() || disabled}
      onClick={() =>
        action === "withdraw" || action === "approve" ? setConfirm(action) : submit(action)
      }
    >
      {t(`impact.actions.${action}`)}
    </Button>
  );
  const people = (id: string) => team.members.find((m) => m.id === id)?.name ?? id.slice(0, 8);
  const action = events.findLast((e) => e.action === "withdraw" || e.action === "approve");
  return (
    <>
      <div className="tide-columns">
        <article>
          <h4>
            {t(active ? "impact.original" : "impact.last")} · {t("impact.version", { version })}
          </h4>
          <p>{item.content}</p>
        </article>
        {active && (
          <label>
            {t("impact.draft")}
            <textarea
              data-testid="correction-content"
              disabled={busy || !!confirm}
              maxLength={4000}
              readOnly={!!pending}
              value={pending?.content ?? content}
              onChange={(e) => setContent(e.target.value)}
            />
          </label>
        )}
      </div>
      <div className="tide-columns">
        {owner && (
          <ImpactTrail
            title={t("impact.uses")}
            empty={t("impact.none")}
            items={item.uses
              .slice()
              .reverse()
              .map((u, i) => {
                const member = team.members.find((m) =>
                  m.connections?.some((c) => c.id === u.connectionId),
                );
                const connection = member?.connections?.find((c) => c.id === u.connectionId);
                const task = team.tasks.find((task) => task.id === u.taskId);
                return {
                  id: String(i),
                  active: u.active,
                  label:
                    (connection?.name ?? t("impact.unknown")) +
                    " · " +
                    t("impact.version", { version: u.version }) +
                    " · " +
                    t(u.active ? "impact.running" : "impact.past"),
                  detail:
                    (task?.title ?? u.taskId.slice(0, 8)) +
                    " · " +
                    t("impact.attempt", { number: u.attempt }) +
                    " · " +
                    u.taskId.slice(0, 8),
                };
              })}
          />
        )}
        <ImpactTrail
          title={t("impact.audit")}
          empty={t("impact.none")}
          items={events
            .slice()
            .reverse()
            .map((e, i) => ({
              id: String(i),
              active: i === 0,
              label:
                t(`impact.events.${e.action}`) +
                " · " +
                people(e.memberId) +
                " · " +
                t("impact.version", { version: e.version }),
              detail:
                e.reason +
                " · " +
                stamp(e.at) +
                (e.stopped.length ? " · " + t("impact.stopped", { count: e.stopped.length }) : ""),
            }))}
        />
      </div>
      {action && seek && (
        <button
          type="button"
          className="tide-open"
          onClick={() => seek(new Date(Date.parse(action.at) - 1).toISOString())}
        >
          {t("impact.history")}
        </button>
      )}
      {active ? (
        <>
          <label>
            {t("impact.reason")}
            <input
              data-testid="change-reason"
              placeholder={t("impact.hint")}
              value={reason}
              disabled={busy || !!confirm}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          {!owner && <p>{t("impact.locked")}</p>}
          {mine && !pending?.reviewerId && <p>{t("impact.waiting")}</p>}
          {confirm ? (
            <>
              <p role="alert">
                {t(`impact.actions.${confirm}`)} · {t("impact.warning")}
              </p>
              <div className="tide-actions">
                <Button
                  size="sm"
                  disabled={busy}
                  variant="ghost"
                  onClick={() => setConfirm(undefined)}
                >
                  {t("impact.cancel")}
                </Button>
                <Button
                  size="sm"
                  data-testid="experience-confirm"
                  disabled={busy}
                  onClick={() => submit(confirm)}
                >
                  {t("impact.confirm")}
                </Button>
              </div>
            </>
          ) : (
            <div className="tide-actions">
              {!pending && button("propose", !content.trim() || content.trim() === item.content)}
              {pending && !mine && !pending.reviewerId && !owner && button("review")}
              {owner && pending && (
                <>
                  {button("reject")}
                  {button("approve", mine && !pending.reviewerId)}
                </>
              )}
              {owner && button("withdraw")}
            </div>
          )}
        </>
      ) : (
        <p>{t("impact.readOnly")}</p>
      )}
    </>
  );
}
