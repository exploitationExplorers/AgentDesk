import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FileArchive, CheckCheck, ShieldCheck, CircleStop, Paperclip } from "lucide-react";
import type { LocateLesson } from "./SopMemoryLink";
import { SopLessonReview } from "./SopLessonReview";
import { teamCan, TeamImportLimit, TeamSopRun, type TeamDetail } from "@agentdesk/shared";
import { teamApiUrl, TeamHttpError, teamRequest } from "../team-api";
import { SopTimeline } from "./SopTimeline";

type Props = {
  locate: LocateLesson;
  team: TeamDetail;
  run: TeamSopRun;
  stages: readonly { title: string; caption: string }[];
  sync: () => Promise<void>;
  token: string;
};
type StepState = "done" | "halted" | "current" | "pending";
type Action = "source" | "resume" | "cancel";

export function SopRunPanel({ team, token, run, stages, sync, locate }: Props) {
  const { t } = useTranslation("team", { keyPrefix: "automations" });
  const [file, setFile] = useState<File>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<Action>();
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const { status, receipts, reason, evidence, currentStepIndex: index } = run;
  const owner = team.me.role === "owner";
  const control = owner || team.me.id === run.triggeredBy;
  const upload = status === "waiting_input" || status === "interrupted";
  const stopped = status === "cancelled" || status === "failed";
  const active = upload || status === "paused" || status === "running";
  const invalid = file && (!/\.zip$/i.test(file.name) || !file.size || file.size > TeamImportLimit);
  async function act(action: Action) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(action);
    setError("");
    const path = `/automations/runs/${run.id}/${action}`;
    const requestId = crypto.randomUUID();
    const { signal } = controller;
    try {
      if (action === "source" && file) {
        const url = await teamApiUrl(`${path}?revision=${run.revision}&requestId=${requestId}`);
        const response = await fetch(url, {
          method: "POST",
          redirect: "error",
          signal,
          body: file,
          headers: { "Content-Type": "application/zip", Authorization: `Bearer ${token}` },
        });
        if (!response.ok) throw new TeamHttpError(response.status);
        TeamSopRun.parse(await response.json());
        setFile(undefined);
      } else {
        TeamSopRun.parse(
          await teamRequest(path, token, { requestId, revision: run.revision }, signal),
        );
      }
    } catch (err) {
      if (!signal.aborted)
        setError(
          t(
            err instanceof TeamHttpError && err.status === 403
              ? "denied"
              : err instanceof TeamHttpError && err.status === 409
                ? "conflict"
                : "actionFailed",
          ),
        );
    } finally {
      await sync();
      pending.current = null;
      setBusy(undefined);
    }
  }
  const steps = stages.map((step, i) => {
    const proof = receipts[i];
    const member = team.members.find((m) => m.id === proof?.by);
    const state: StepState = proof
      ? "done"
      : i !== index
        ? "pending"
        : stopped || status === "interrupted"
          ? "halted"
          : "current";
    return {
      title: step.title,
      state,
      caption: proof
        ? t("by", {
            name: member?.name ?? proof.by.slice(0, 8),
            at: new Date(proof.at).toLocaleString(),
            id: proof.id.slice(0, 8),
          })
        : step.caption,
    };
  });
  const metrics = evidence
    ? (["rows", "images", "duplicates", "fixes", "formulas", "warnings"] as const).map((key) => ({
        label: t(`metrics.${key}`),
        value: String(evidence[key]),
      }))
    : [];
  const label =
    status === "paused"
      ? t(index === 1 ? "reviewPending" : "ownerPending")
      : t(`runStatus.${status}`);
  return (
    <SopTimeline
      title={run.sopTitle}
      status={label}
      steps={steps}
      metrics={metrics}
      digest={evidence?.digest}
    >
      {evidence && !!evidence.cells.length && (
        <p className="p47-warn">{t("issues", { cells: evidence.cells.join("  /  ") })}</p>
      )}
      {reason && <p className="p47-warn">{t(`reason.${reason}`)}</p>}
      {status === "completed" && (
        <p className="p47-success">
          <ShieldCheck size={17} />
          {t("signed")}
        </p>
      )}
      {status === "completed" && owner && teamCan(team.room, team.me, "knowledge") && (
        <SopLessonReview {...{ team, token, run, locate }} />
      )}
      {active && !control && <p>{t("observer")}</p>}
      {control && upload && (
        <label className="p47-upload">
          <FileArchive size={25} />
          <span>
            <strong>{file?.name ?? t("choose")}</strong>
            <small>{t("archiveHelp")}</small>
          </span>
          <Paperclip size={17} />
          <input
            type="file"
            accept=".zip,application/zip"
            aria-label={t("choose")}
            data-testid="sop-archive"
            disabled={!!busy}
            onChange={(e) => {
              setFile(e.currentTarget.files?.[0]);
              setError("");
            }}
          />
        </label>
      )}
      {invalid && <p role="alert">{t("archiveLimit")}</p>}
      {error && active && <p role="alert">{error}</p>}
      {control && active && (
        <div className="p47-row">
          {upload && (
            <button
              className="p47-primary"
              data-testid="sop-inspect"
              disabled={!!busy || !file || invalid}
              onClick={() => void act("source")}
            >
              {t(status === "interrupted" ? "recover" : "inspect")}
            </button>
          )}
          {status === "paused" && (index === 1 || owner) && (
            <button
              className="p47-primary"
              data-testid={index === 1 ? "sop-review" : "sop-report"}
              disabled={!!busy}
              onClick={() => void act("resume")}
            >
              <CheckCheck size={16} />
              {t(index === 1 ? "review" : "report")}
            </button>
          )}
          {status === "paused" && index === 2 && !owner && <p>{t("ownerOnly")}</p>}
          {busy === "source" ? (
            <button className="p47-quiet" onClick={() => pending.current?.abort()}>
              <CircleStop size={15} />
              {t("interrupt")}
            </button>
          ) : (
            <button
              data-testid="sop-cancel"
              className="p47-quiet"
              disabled={!!busy}
              onClick={() => {
                if (window.confirm(t("confirmCancel"))) void act("cancel");
              }}
            >
              <CircleStop size={15} />
              {t("cancel")}
            </button>
          )}
        </div>
      )}
      <div className="p47-meta">
        <span>{t("started", { name: run.triggeredByName, id: run.id.slice(0, 8) })}</span>
        <time>{new Date(run.startedAt).toLocaleString()}</time>
      </div>
    </SopTimeline>
  );
}
