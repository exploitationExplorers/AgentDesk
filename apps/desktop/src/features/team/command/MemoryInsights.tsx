import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChartNoAxesCombined, ChevronRight } from "lucide-react";
import { Dialog, Button } from "@agentdesk/ui";
import {
  TeamMemoryInsights,
  TeamMemoryRecallInput,
  type TeamConversationInput,
  type TeamConversationResult,
  type TeamMemoryFeedback,
} from "@agentdesk/shared";
import { teamRequest } from "../team-api";
import { GovernanceDialog, type GovernanceFocus } from "./GovernanceDialog";
import "./memory-insights.css";

interface Props {
  token: string;
  environment: TeamConversationInput["handoffEnvironment"];
  turn?: TeamConversationResult;
  busy: boolean;
  resume: (id: string) => void;
  review: () => void;
}
const percentage = (n: number, total: number) =>
  total ? Math.round((100 * n) / total) + "%" : "—";

function MemoryInsights(props: Props) {
  const { t } = useTranslation("team");
  const [open, setOpen] = useState(false);
  const [focus, govern] = useState<GovernanceFocus | "queue">();
  if (focus)
    return (
      <GovernanceDialog
        token={props.token}
        environment={props.environment}
        focus={focus === "queue" ? undefined : focus}
        close={() => govern(undefined)}
      />
    );
  return (
    <>
      <button
        type="button"
        disabled={props.busy}
        className="lens-trigger"
        onClick={() => setOpen(true)}
      >
        <ChartNoAxesCombined size={15} aria-hidden />
        {t("lens.title")}
      </button>
      {open && (
        <Dialog
          open
          onOpenChange={setOpen}
          title={t("lens.title")}
          description={t("lens.scope")}
          closeLabel={t("page.close")}
          className="memory-lens-dialog"
        >
          <LensBody
            {...props}
            govern={govern}
            resume={(id) => {
              setOpen(false);
              props.resume(id);
            }}
            review={() => {
              setOpen(false);
              props.review();
            }}
          />
        </Dialog>
      )}
    </>
  );
}

function LensBody({
  token,
  environment,
  turn,
  resume,
  review,
  govern,
}: Props & { govern: (focus: GovernanceFocus | "queue") => void }) {
  const { t: gov } = useTranslation("governance");
  const { t } = useTranslation("team");
  const [view, setView] = useState<TeamMemoryInsights>();
  const [failed, setFailed] = useState(false);
  const [verdict, setVerdict] = useState<TeamMemoryFeedback>();
  const [pending, setPending] = useState(false);
  const receipt = turn?.memoryReceipt;
  useEffect(() => {
    const controller = new AbortController();
    void teamRequest<unknown>(
      "/memory/insights",
      token,
      { environment, withGovernance: true },
      controller.signal,
    )
      .then((raw) => {
        if (!controller.signal.aborted) setView(TeamMemoryInsights.parse(raw));
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [token, environment]);
  async function rate(value: TeamMemoryFeedback) {
    if (!receipt || pending) return;
    setPending(true);
    try {
      const raw = await teamRequest<unknown>("/memory/insights", token, {
        environment,
        withGovernance: true,
        rating: { sampleId: receipt.sampleId, verdict: value },
      });
      setView(TeamMemoryInsights.parse(raw));
      setVerdict(value);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  if (failed) return <p role="alert">{t("lens.failed")}</p>;
  if (!view) return <p role="status">{t("lens.loading")}</p>;
  const { stats: s, topics, issues } = view;
  const labeled = s.correct + s.wrong + s.missed + s.irrelevant;
  const choices: TeamMemoryFeedback[] = receipt?.topicId
    ? ["correct", "wrong"]
    : ["missed", "irrelevant"];
  return (
    <div className="memory-lens">
      <div className="lens-grid">
        <div>
          <span>{t("lens.accuracy")}</span>
          <strong>{percentage(s.correct + s.irrelevant, labeled)}</strong>
        </div>
        <div>
          <span>{t("lens.falseHits")}</span>
          <strong>{percentage(s.wrong, s.correct + s.wrong)}</strong>
        </div>
        <div>
          <span>{t("lens.latency")}</span>
          <strong>{s.p95Ms === undefined ? "—" : s.p95Ms + " ms"}</strong>
        </div>
        <div>
          <span>{t("lens.tokens")}</span>
          <strong>{s.tokens?.toLocaleString() ?? "—"}</strong>
        </div>
      </div>
      <p className="text-xs text-muted" role="status">
        {t("lens.report", { ...s, labeled })}
      </p>
      {receipt && (
        <div className="lens-row">
          <b>{t("lens.rate")}</b>
          <div className="flex flex-wrap gap-2">
            {choices.map((value) => (
              <button
                className="lens-trigger"
                key={value}
                type="button"
                disabled={pending}
                aria-pressed={verdict === value}
                onClick={() => void rate(value)}
              >
                {t(`lens.${value}`)}
              </button>
            ))}
          </div>
        </div>
      )}
      {receipt && (verdict === "wrong" || verdict === "missed") && (
        <Button size="sm" disabled={pending} onClick={() => govern({ sampleId: receipt.sampleId })}>
          {gov("resolve")}
          <ChevronRight size={14} aria-hidden />
        </Button>
      )}
      <section>
        <h3>{t("lens.topics")}</h3>
        {topics.length === 0 && <p className="text-muted">{t("lens.empty")}</p>}
        {topics.map((topic) => (
          <button
            type="button"
            className="lens-topic"
            key={topic.id}
            disabled={pending}
            onClick={() => resume(topic.id)}
          >
            <span>
              <b>{topic.title}</b>
              <small>
                {t("lens.version", { version: topic.version })} ·{" "}
                {new Date(topic.savedAt).toLocaleString()} {topic.changed && t("lens.changed")}
              </small>
            </span>
            <span className="inline-flex shrink-0 items-center text-brand">
              {t("lens.resume")}
              <ChevronRight size={14} />
            </span>
          </button>
        ))}
      </section>
      <section>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="mr-auto">{t("lens.issues", { count: view.totalIssues })}</h3>
          <Button type="button" size="sm" disabled={pending} onClick={() => govern("queue")}>
            {gov("inbox")}
          </Button>
          <Button type="button" size="sm" disabled={pending} onClick={review}>
            {t("lens.open")}
          </Button>
        </div>
        {!issues.length && <p className="text-muted">{t("lens.clean")}</p>}
        {issues.map((issue, i) =>
          issue.id ? (
            <button
              type="button"
              className="lens-topic"
              key={issue.id}
              disabled={pending}
              onClick={() => govern({ id: issue.id! })}
            >
              <b>{issue.titles.join(" · ")}</b>
              <span className="inline-flex items-center gap-1 text-brand">
                {t(`lens.${issue.kind}`)}
                <ChevronRight size={14} aria-hidden />
              </span>
            </button>
          ) : (
            <div className="lens-row" key={i}>
              <b>{issue.titles.join(" · ")}</b>
              <span className="text-muted">{t(`lens.${issue.kind}`)}</span>
            </div>
          ),
        )}
      </section>
    </div>
  );
}

export interface MemoryOptions {
  track?: boolean;
  includeKnowledge?: boolean;
  handoffEnvironment?: TeamConversationInput["handoffEnvironment"];
}
export function MemoryControls({
  token,
  dirty,
  canAssess,
  options,
  change,
  busy,
  turn,
  resume,
  review,
}: Omit<Props, "environment"> & {
  dirty: boolean;
  canAssess: boolean;
  options: MemoryOptions;
  change: (next: MemoryOptions) => void;
}) {
  const { t } = useTranslation("team");
  const { includeKnowledge = false, track = false, handoffEnvironment } = options;
  return (
    <>
      <label className="mt-2 flex items-center gap-2 text-xs text-muted">
        <input
          type="checkbox"
          checked={includeKnowledge}
          disabled={busy}
          onChange={(event) => {
            change({ includeKnowledge: event.currentTarget.checked });
          }}
        />
        {t("conversation.useKnowledge")}
      </label>
      {canAssess && includeKnowledge && (
        <div className="mt-2 flex items-center flex-wrap gap-2 text-xs text-muted">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              disabled={busy}
              checked={track}
              onChange={(event) => {
                change({ ...options, track: event.currentTarget.checked });
              }}
            />
            {t("lens.optIn")}
          </label>
          {track && (
            <MemoryInsights
              token={token}
              environment={handoffEnvironment}
              busy={busy || dirty}
              turn={turn}
              resume={resume}
              review={review}
            />
          )}
        </div>
      )}
      {includeKnowledge && (
        <label className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
          {t("memory.sendHandoffs")}
          <select
            value={handoffEnvironment ?? ""}
            disabled={busy}
            className="rounded-lg border border-border bg-surface p-1 text-fg"
            onChange={(event) => {
              change({
                ...options,
                handoffEnvironment: event.target.value
                  ? TeamMemoryRecallInput.shape.environment.parse(event.target.value)
                  : undefined,
              });
            }}
          >
            <option value="">{t("memory.none")}</option>
            {(["development", "test", "production"] as const).map((value) => (
              <option key={value} value={value}>
                {t(`memory.${value}`)}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}
