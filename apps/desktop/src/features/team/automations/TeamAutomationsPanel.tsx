import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ChevronRight, Plus, Play, Clock3, Layers, History, X } from "lucide-react";
import { GlassSurface } from "@agentdesk/ui";
import {
  TeamAutomationsOverview,
  TeamSopRun,
  teamCan,
  type TeamDetail,
  type TeamSopPlaybookInput,
} from "@agentdesk/shared";
import { teamRequest, TeamHttpError } from "../team-api";
import { SopTimeline } from "./SopTimeline";
import { SopWorkspace } from "./SopWorkspace";
import { SopRunPanel } from "./SopRunPanel";
import type { LocateLesson } from "./SopMemoryLink";
import "./sop.css";

type Props = {
  initialRunId?: string;
  locate: LocateLesson;
  team: TeamDetail;
  token: string;
  refreshed: () => Promise<unknown>;
};
type Command =
  | { kind: "create"; input: TeamSopPlaybookInput }
  | { kind: "toggle"; id: string; enabled: boolean }
  | { kind: "run"; id: string; requestId: string };

export function TeamAutomationsPanel(props: Props) {
  const { t } = useTranslation("team");
  const { room, me } = props.team;
  if (!teamCan(room, me, "testImport"))
    return (
      <p className="p-6" role="status">
        {t("automations.denied")}
      </p>
    );
  return (
    <SopPanel key={[room.id, me.id, room.access?.revision, me.businessRole].join(":")} {...props} />
  );
}

function SopPanel({ team, token, refreshed, initialRunId, locate }: Props) {
  const { t } = useTranslation("team", { keyPrefix: "automations" });
  const owner = team.me.role === "owner";
  const [editing, setEditing] = useState(false);
  const [selected, select] = useState(initialRunId);
  const overview = useQuery({
    queryKey: ["team", team.room.id, team.me.id, team.room.access?.revision, "automations"],
    queryFn: async ({ signal }) =>
      TeamAutomationsOverview.parse(
        await teamRequest<unknown>("/automations", token, undefined, signal),
      ),
    gcTime: 0,
    refetchInterval: ({ state }) =>
      state.data?.runs.some((r) => r.status === "running") ? 750 : 4000,
    retry: false,
  });
  const sync = async () => {
    await Promise.all([overview.refetch(), refreshed()]);
  };
  const action = useMutation({
    mutationFn: async (op: Command) => {
      const url = "/automations/playbooks";
      if (op.kind === "create") await teamRequest(url, token, op.input);
      else if (op.kind === "toggle")
        await teamRequest(`${url}/${op.id}/toggle`, token, { enabled: op.enabled });
      else
        return TeamSopRun.parse(
          await teamRequest(`${url}/${op.id}/run`, token, { requestId: op.requestId }),
        );
    },
    onSuccess: (next, op) => {
      if (next) select(next.id);
      if (op.kind === "create") setEditing(false);
    },
    onSettled: sync,
  });
  if (overview.isError || !overview.data)
    return (
      <p className="p-6" role="status">
        {overview.isError
          ? t(
              overview.error instanceof TeamHttpError && overview.error.status === 403
                ? "denied"
                : "unavailable",
            )
          : t("loading")}
      </p>
    );
  const { playbooks, runs, compute } = overview.data;
  const run = selected ? runs.find((r) => r.id === selected) : runs[0];
  const creating = owner && (editing || !playbooks.length);
  const stages = [
    {
      title: t("defaultStepInspect"),
      caption: t("inspectHelp"),
      gate: "auto",
      tool: "archive.inspect",
    },
    {
      title: t("defaultStepConfirm"),
      caption: t("reviewHelp"),
      gate: "pause_confirm",
      tool: "archive.review",
    },
    {
      title: t("defaultStepReport"),
      caption: t("reportHelp"),
      gate: "owner_approval",
      tool: "archive.report",
    },
  ] as const;
  const library = (
    <div className="p47-library">
      <GlassSurface className="p47-pane">
        <h2>
          <Layers size={16} />
          {t("playbooksTitle")}
          <small>{playbooks.length}</small>
        </h2>
        {!playbooks.length && <p>{t("emptyPlaybooks")}</p>}
        {playbooks.map((book) => {
          const real =
            book.targetSurface === "web" &&
            book.requiresApproval &&
            book.steps.length === stages.length &&
            stages.every(
              ({ tool, gate }, i) => book.steps[i]?.tool === tool && book.steps[i]?.gate === gate,
            );
          return (
            <article className="p47-template" key={book.id}>
              <strong>{book.title}</strong>
              <span>
                <Clock3 size={13} />
                {!real
                  ? t("runStatus.rehearsal")
                  : book.triggerKind === "cron"
                    ? t("cron", { schedule: book.cronExpression })
                    : t("triggerManual")}
              </span>
              <p>{book.summary}</p>
              {real && (
                <div className="p47-row">
                  <button
                    className="p47-primary"
                    data-testid="sop-start"
                    disabled={!book.enabled || action.isPending}
                    onClick={() => {
                      setEditing(false);
                      action.mutate({ kind: "run", id: book.id, requestId: crypto.randomUUID() });
                    }}
                  >
                    <Play size={14} />
                    {t("runAction")}
                  </button>
                  {owner && (
                    <button
                      className="p47-quiet"
                      disabled={action.isPending}
                      onClick={() => {
                        if (
                          book.enabled &&
                          runs.some((r) => r.sopId === book.id && !r.finishedAt) &&
                          !window.confirm(t("confirmDisable"))
                        )
                          return;
                        action.mutate({ kind: "toggle", id: book.id, enabled: !book.enabled });
                      }}
                    >
                      {t(book.enabled ? "disable" : "enable")}
                    </button>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </GlassSurface>
      <GlassSurface className="p47-pane">
        <h2>
          <History size={16} />
          {t("runsTitle")}
          <small>{runs.length}</small>
        </h2>
        {!runs.length && <p>{t("emptyRuns")}</p>}
        {runs.map((item) => (
          <button
            className="p47-history"
            key={item.id}
            aria-pressed={!creating && item.id === run?.id}
            onClick={() => {
              setEditing(false);
              select(item.id);
            }}
          >
            <span>
              <strong>{item.sopTitle}</strong>
              <small>
                {new Date(item.startedAt).toLocaleTimeString()} · {t(`runStatus.${item.status}`)} ·{" "}
                {item.id.slice(0, 8)}
              </small>
            </span>
            <ChevronRight size={16} />
          </button>
        ))}
      </GlassSurface>
      <details className="p47-compute">
        <summary>{t("computeTitle")}</summary>
        <p>
          {compute.plannerConfigured
            ? t("computeConfigured", { model: compute.modelId ?? compute.providerName })
            : t("computeUnconfigured")}
        </p>
        <p>
          {t("localRunners", {
            count: team.members.filter(
              (m) => !m.revoked && m.connectedAt && m.mount?.active !== false,
            ).length,
          })}
        </p>
      </details>
    </div>
  );
  return (
    <div className="p47-panel">
      <SopWorkspace
        title={t("title")}
        subtitle={t("subtitle")}
        badge={t("readonly")}
        library={library}
        action={
          owner &&
          !!playbooks.length && (
            <button className="p47-secondary" onClick={() => setEditing(!editing)}>
              {editing ? <X size={16} /> : <Plus size={16} />}
              {t(editing ? "close" : "createTitle")}
            </button>
          )
        }
      >
        {action.isError && <p role="alert">{t("actionFailed")}</p>}
        {creating ? (
          <SopEditor
            save={(input) =>
              action.mutate({
                kind: "create",
                input: {
                  ...input,
                  steps: stages.map(({ title, tool, gate }) => ({ title, tool, gate })),
                },
              })
            }
            busy={action.isPending}
          />
        ) : selected && !run ? (
          <p role="status">{t("lessons.expired")}</p>
        ) : run && run.status !== "rehearsal" ? (
          <SopRunPanel key={run.id} {...{ run, team, token, sync, locate }} stages={stages} />
        ) : (
          <SopTimeline
            title={t("preview")}
            status={t(run ? "runStatus.rehearsal" : "ready")}
            steps={stages.map((step) => ({ ...step, state: "pending" }))}
            metrics={[]}
          >
            <p>{t(run ? "legacyHelp" : "readyHelp")}</p>
          </SopTimeline>
        )}
      </SopWorkspace>
    </div>
  );
}

function SopEditor({
  busy,
  save,
}: {
  busy: boolean;
  save: (input: Omit<TeamSopPlaybookInput, "steps">) => void;
}) {
  const { t } = useTranslation("team", { keyPrefix: "automations" });
  const [scheduled, setScheduled] = useState(false);
  return (
    <GlassSurface className="p47-pane">
      <form
        className="p47-editor"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          const value = (field: string) => String(form.get(field) ?? "").trim();
          if (!busy && value("title") && value("summary"))
            save({
              title: value("title"),
              summary: value("summary"),
              triggerKind: scheduled ? "cron" : "manual",
              cronExpression: scheduled ? value("cron") : undefined,
              targetSurface: "web",
              requiresApproval: true,
            });
        }}
      >
        <h2>{t("createTitle")}</h2>
        <label>
          {t("fieldTitle")}
          <input
            required
            maxLength={120}
            name="title"
            data-testid="sop-title"
            defaultValue={t("preset")}
          />
        </label>
        <label>
          {t("fieldSummary")}
          <textarea
            required
            maxLength={600}
            rows={2}
            name="summary"
            defaultValue={t("presetSummary")}
          />
        </label>
        <label>
          {t("fieldTrigger")}
          <select
            data-testid="sop-trigger"
            onChange={(e) => setScheduled(e.target.value === "cron")}
          >
            <option value="manual">{t("triggerManual")}</option>
            <option value="cron">{t("triggerCron")}</option>
          </select>
        </label>
        {scheduled && (
          <label>
            {t("fieldCron")}
            <input
              name="cron"
              required
              data-testid="sop-cron"
              defaultValue="0 9 * * *"
              maxLength={80}
            />
          </label>
        )}
        <p>{t(scheduled ? "cronHelp" : "presetHelp")}</p>
        <button type="submit" data-testid="sop-save" className="p47-primary" disabled={busy}>
          {t("createAction")}
        </button>
      </form>
    </GlassSurface>
  );
}
