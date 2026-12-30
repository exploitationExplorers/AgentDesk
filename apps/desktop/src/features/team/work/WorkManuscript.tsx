import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Check, Copy, GitCompare, FileCheck2 } from "lucide-react";
import {
  TeamWorkContent,
  type TeamDetail,
  type TeamWorkItem,
  type TeamWorkDecision,
} from "@agentdesk/shared";
import { teamRequest } from "../team-api";
import "./work-manuscript.css";

type Props = {
  item: TeamWorkItem;
  team: TeamDetail;
  token: string;
  busy: boolean;
  act: (d: TeamWorkDecision) => void;
};

function EditionComparison({ data, team }: { data: TeamWorkContent; team: TeamDetail }) {
  const { t, i18n } = useTranslation("team", { keyPrefix: "work.manuscript" });
  const [version, select] = useState<number>();
  const past = data.previous.find((v) => v.version === version);
  const feedback = past ?? (data.status === "review" ? data.previous[0] : undefined);
  const label = (v: number) => t("version", { version: v });
  return (
    <section className="work-editions">
      <div className="ops-toolbar">
        <strong>
          {label(data.version)}
          {data.source && " · " + t(data.source)}
        </strong>
        {!!data.previous.length && (
          <div className="ops-toolbar" role="group" aria-label={t("history")}>
            {data.previous.map((v) => (
              <button
                type="button"
                key={v.version}
                aria-pressed={v === past}
                onClick={() => select(v === past ? undefined : v.version)}
              >
                <GitCompare size={14} aria-hidden />
                {t("compare", { version: v.version })}
              </button>
            ))}
          </div>
        )}
      </div>
      {feedback && (
        <p className="ops-hint">
          {t("feedback", {
            name:
              team.members.find((m) => m.id === feedback.reviewerId)?.name ??
              feedback.reviewerId.slice(0, 8),
            time: new Date(feedback.returnedAt).toLocaleString(i18n.language),
          })}{" "}
          · {feedback.reason}
        </p>
      )}
      {past ? (
        <>
          <div className="work-split">
            <div>
              <strong>
                {label(past.version)} · {t("before")}
              </strong>
              <div className="ops-copy">{past.draft}</div>
            </div>
            <div>
              <strong>
                {label(data.version)} · {t("current")}
              </strong>
              <div className="ops-copy">{data.draft}</div>
            </div>
          </div>
          {past.draft === data.draft && (
            <p role="status" className="ops-hint">
              {t("same")}
            </p>
          )}
        </>
      ) : (
        <div className="ops-copy">{data.draft}</div>
      )}
    </section>
  );
}

export function WorkManuscript({ item, team, token, act, busy }: Props) {
  const { t, i18n } = useTranslation("team", { keyPrefix: "work" });
  const { status, revision } = item;
  const owner = team.me.role === "owner";
  const mine = team.me.id === item.memberId;
  const name = (id: string) => team.members.find((m) => m.id === id)?.name ?? id.slice(0, 8);
  const date = (iso: string) => new Date(iso).toLocaleString(i18n.language);
  const [time, schedule] = useState("");
  const [reason, comment] = useState("");
  const [note, edit] = useState("");
  const [copy, setCopy] = useState<"idle" | "busy" | "copied" | "copyError">("idle");
  const invalid = !!time && !(Date.parse(time) > Date.now());
  const link = /https?:\/\/|www\./iu.test(note);
  const detail = useQuery({
    queryKey: [
      "team",
      team.room.id,
      team.me.id,
      "work-content",
      team.room.access?.revision ?? 0,
      item.id,
      revision,
    ],
    gcTime: 0,
    retry: false,
    refetchInterval: status === "scheduled" ? 5000 : false,
    queryFn: async ({ signal }) => {
      const path = "/operations/work/" + item.id + "/content?revision=" + revision;
      const data = TeamWorkContent.parse(await teamRequest(path, token, undefined, signal));
      if (
        data.roomId !== team.room.id ||
        data.viewerId !== team.me.id ||
        data.workId !== item.id ||
        data.revision !== revision ||
        data.status !== status ||
        data.draft !== item.draft ||
        (data.receipt &&
          (data.receipt.version !== data.version || data.receipt.memberId !== item.memberId)) ||
        (data.ready && status !== "approved" && status !== "scheduled")
      )
        throw Error();
      return data;
    },
  });
  const data = detail.data;
  if (detail.isError)
    return (
      <div role="alert" className="ops-toolbar">
        <p>{t("changed")}</p>
        <button onClick={() => void detail.refetch()}>{t("refresh")}</button>
      </div>
    );
  if (!data) return <p role="status">{t("load")}</p>;
  const { receipt } = data;
  async function copyApproved() {
    setCopy("busy");
    try {
      const result = await detail.refetch({ throwOnError: true });
      if (!result.data?.ready || result.data.version !== data?.version) throw Error();
      await navigator.clipboard.writeText(result.data.draft);
      setCopy("copied");
    } catch {
      setCopy("copyError");
    }
  }
  return (
    <fieldset disabled={busy || copy === "busy"} className="ops-fields">
      {status === "review" && item.reason && !data.previous.length && (
        <p className="ops-hint">
          {t("reason")} · {item.reason}
        </p>
      )}
      <EditionComparison {...{ data, team }} />
      {owner && status === "review" && (
        <>
          <label>
            {t("date")}
            <input type="datetime-local" value={time} onChange={(e) => schedule(e.target.value)} />
          </label>
          {invalid && <p role="alert">{t("future")}</p>}
          <button
            className="ops-solid"
            disabled={invalid}
            onClick={() =>
              act({
                action: "approve",
                revision,
                scheduledFor: time ? new Date(time).toISOString() : undefined,
              })
            }
          >
            {t(time ? "schedule" : "approve")}
          </button>
          <label>
            {t("reason")}
            <textarea
              rows={2}
              value={reason}
              maxLength={300}
              onChange={(e) => comment(e.target.value)}
            />
          </label>
          <button
            disabled={!reason.trim()}
            onClick={() => act({ action: "return", revision, reason })}
          >
            {t("return")}
          </button>
        </>
      )}
      {data.approvedAt && (
        <p>{t("manuscript.approved", { version: data.version, time: date(data.approvedAt) })}</p>
      )}
      {status === "scheduled" && !data.ready && (
        <p className="ops-hint">{t("manuscript.planned")}</p>
      )}
      {data.ready && (
        <div className="ops-toolbar">
          <p>{t("manuscript.manual")}</p>
          <button type="button" onClick={() => void copyApproved()}>
            {copy === "copied" ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
            <span aria-live="polite">
              {copy === "copied" ? t("manuscript.copied") : t("manuscript.copy")}
            </span>
          </button>
          {copy === "copyError" && <p role="alert">{t("manuscript.copyError")}</p>}
        </div>
      )}
      {receipt && (
        <section className="work-receipt">
          <div>
            <FileCheck2 size={16} aria-hidden />
            <strong>{t("manuscript.receipt", { version: receipt.version })}</strong>
          </div>
          <div>{receipt.note}</div>
          <p>
            {name(receipt.memberId)} · {date(receipt.recordedAt)} · {t("manuscript.internal")}
          </p>
        </section>
      )}
      {data.ready && mine && !receipt && (
        <>
          <label>
            {t("manuscript.note")}
            <textarea
              maxLength={300}
              rows={2}
              placeholder={t("manuscript.placeholder")}
              value={note}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          {link && <p role="alert">{t("manuscript.noLink")}</p>}
          <button
            className="ops-solid"
            disabled={!note.trim() || link}
            onClick={() => act({ action: "record", revision, note })}
          >
            {t("manuscript.record")}
          </button>
        </>
      )}
      {data.ready && owner && (
        <button
          className={receipt ? "ops-solid" : undefined}
          disabled={!!note.trim()}
          onClick={() => act({ action: "finish", revision })}
        >
          {receipt ? t("manuscript.confirm") : t("manuscript.finishWithout")}
        </button>
      )}
      {(status === "approved" || status === "scheduled") && !receipt && (
        <button onClick={() => act({ action: "cancel", revision })}>{t("cancel")}</button>
      )}
      {status === "finished" && (
        <p>
          {data.finishedBy && name(data.finishedBy) + " · " + date(item.updatedAt) + " · "}
          {t("manuscript.closed")}
        </p>
      )}
    </fieldset>
  );
}
