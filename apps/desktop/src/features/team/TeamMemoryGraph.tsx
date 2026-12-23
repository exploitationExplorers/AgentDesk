import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { History, RefreshCw, RotateCcw, Sparkles } from "lucide-react";
import {
  TeamMemoryGraph as TeamMemoryGraphSchema,
  TeamMemoryRecallInput,
  type TeamMemoryGraph as TeamMemoryGraphData,
  type TeamMemoryGraphNode,
} from "@agentdesk/shared";
import { Button } from "@agentdesk/ui";
import { teamRequest } from "./team-api";
import { formatTeamMemoryTimestamp, TeamMemoryEvidenceCard } from "./TeamMemoryEvidenceCard";
import { TeamMemoryGraphCanvas } from "./TeamMemoryGraphCanvas";

interface TeamMemoryGraphProps {
  roomId: string;
  memberId: string;
  token: string;
}

type TeamEnv = TeamMemoryRecallInput["environment"];
const ENVS: readonly TeamEnv[] = ["development", "test", "production"];

function toUtcIsoMillis(localDateTime: string): string | null {
  const trimmed = localDateTime.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

function toLocalSecondsInput(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}T${pad(parsed.getHours())}:${pad(parsed.getMinutes())}:${pad(parsed.getSeconds())}`;
}

export function TeamMemoryGraph({ roomId, memberId, token }: TeamMemoryGraphProps) {
  const { t, i18n } = useTranslation("team");
  const displayLocale = i18n.resolvedLanguage || i18n.language;
  const [environment, setEnvironment] = useState<TeamEnv>("development");
  const [asOfInput, setAsOfInput] = useState("");
  const [preciseDraft, setPreciseDraft] = useState<{ input: string; iso: string }>();
  const [activeAsOf, setActiveAsOf] = useState<string>();
  const [selectedId, setSelectedId] = useState<string>();
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isHistorical = Boolean(activeAsOf);
  const queryKey = [
    "team",
    roomId,
    memberId,
    "knowledge",
    "memory-graph",
    environment,
    activeAsOf ?? "live",
  ] as const;

  useEffect(() => {
    setActiveAsOf(undefined);
    setAsOfInput("");
    setPreciseDraft(undefined);
  }, [roomId, memberId]);

  useEffect(() => {
    setSelectedId(undefined);
  }, [roomId, memberId, environment, activeAsOf]);

  const graphQuery = useQuery({
    queryKey,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ environment });
      if (activeAsOf) params.set("asOf", activeAsOf);
      const parsed = TeamMemoryGraphSchema.parse(
        await teamRequest<unknown>(`/memory/graph?${params}`, token, undefined, signal),
      );
      const matchesAsOf = activeAsOf ? parsed.asOf === activeAsOf : parsed.asOf === undefined;
      if (parsed.roomId !== roomId || parsed.environment !== environment || !matchesAsOf) {
        throw new Error("TEAM_MEMORY_GRAPH_SCOPE_MISMATCH");
      }
      return parsed;
    },
  });

  useEffect(() => {
    if (graphQuery.isError) setSelectedId(undefined);
  }, [graphQuery.isError]);

  const graph: TeamMemoryGraphData | undefined =
    !graphQuery.isError &&
    graphQuery.data?.roomId === roomId &&
    graphQuery.data?.environment === environment &&
    (activeAsOf ? graphQuery.data?.asOf === activeAsOf : graphQuery.data?.asOf === undefined)
      ? graphQuery.data
      : undefined;

  const nodes = useMemo(() => graph?.nodes ?? [], [graph]);
  const edges = useMemo(() => graph?.edges ?? [], [graph]);
  const selectedNode = useMemo(
    () => (selectedId ? nodes.find((node) => node.id === selectedId) : undefined),
    [nodes, selectedId],
  );

  const candidateAsOf = useMemo(() => {
    const normalizedInput = toUtcIsoMillis(asOfInput);
    if (preciseDraft && normalizedInput && toUtcIsoMillis(preciseDraft.input) === normalizedInput) {
      return preciseDraft.iso;
    }
    return normalizedInput;
  }, [asOfInput, preciseDraft]);

  const candidateMs = candidateAsOf ? Date.parse(candidateAsOf) : Number.NaN;
  const isFutureSelection = !Number.isNaN(candidateMs) && candidateMs > nowMs;
  const maxLocalInput = useMemo(() => toLocalSecondsInput(new Date(nowMs).toISOString()), [nowMs]);

  function applyReplay() {
    if (!candidateAsOf) return;
    const currentNow = Date.now();
    if (Date.parse(candidateAsOf) > currentNow) {
      setNowMs(currentNow);
      return;
    }
    setSelectedId(undefined);
    if (activeAsOf === candidateAsOf) {
      void graphQuery.refetch();
      return;
    }
    setActiveAsOf(candidateAsOf);
  }

  function backToLive() {
    setSelectedId(undefined);
    setActiveAsOf(undefined);
    setAsOfInput("");
    setPreciseDraft(undefined);
    setNowMs(Date.now());
  }

  function replayBeforeReview(node: TeamMemoryGraphNode) {
    const ms = Date.parse(node.recordedAt);
    if (Number.isNaN(ms)) return;
    const beforeIso = new Date(ms - 1).toISOString();
    const localInput = toLocalSecondsInput(beforeIso);
    setSelectedId(undefined);
    setActiveAsOf(beforeIso);
    setAsOfInput(localInput);
    setPreciseDraft({ input: localInput, iso: beforeIso });
    setNowMs(Date.now());
  }

  return (
    <section
      data-testid="team-memory-graph"
      aria-label={t("memoryGraph.title")}
      className="grid min-w-0 gap-3 rounded-xl border border-border bg-surface p-4 lg:col-span-2"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex flex-wrap items-center gap-2 font-medium text-fg">
            <Sparkles size={16} className="shrink-0 text-brand" />
            <span>{t("memoryGraph.title")}</span>
            {isHistorical && (
              <span className="rounded-full border border-amber-400/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-200">
                {t("memoryGraph.replay.badge")}
              </span>
            )}
            {graph?.truncated && (
              <span className="rounded-full border border-amber-400/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-300">
                {t("memoryGraph.truncated")}
              </span>
            )}
          </h3>
          {!isHistorical && (
            <p className="mt-0.5 text-xs text-muted">{t("memoryGraph.description")}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            data-testid="team-memory-environment"
            aria-label={t("memoryGraph.environment")}
            value={environment}
            onChange={(event) => {
              setEnvironment(TeamMemoryRecallInput.shape.environment.parse(event.target.value));
              setSelectedId(undefined);
            }}
            className="rounded-lg border border-border bg-surface-2 px-2.5 py-1.5 text-xs text-fg"
          >
            {ENVS.map((env) => (
              <option key={env} value={env}>
                {t(`memory.${env}`)}
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="team-memory-refresh"
            disabled={graphQuery.isFetching}
            onClick={() => void graphQuery.refetch()}
          >
            <RefreshCw size={13} />
            {t("memoryGraph.refresh")}
          </Button>
        </div>
      </div>

      {/* Historical review-time replay controls (read-only) */}
      <div className="space-y-1.5 rounded-lg border border-border/80 bg-surface-2/45 px-2.5 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-muted">
            <History size={13} className="shrink-0 text-amber-500" />
            <span>{t("memoryGraph.replay.pickerLabel")}</span>
            <input
              type="datetime-local"
              step="1"
              max={maxLocalInput}
              data-testid="team-memory-as-of"
              aria-label={t("memoryGraph.replay.pickerLabel")}
              aria-invalid={isFutureSelection || undefined}
              value={asOfInput}
              onFocus={() => setNowMs(Date.now())}
              onChange={(event) => {
                const nextValue = event.target.value;
                const nextNormalized = toUtcIsoMillis(nextValue);
                setNowMs(Date.now());
                setAsOfInput(nextValue);
                setPreciseDraft((prev) =>
                  prev && nextNormalized && toUtcIsoMillis(prev.input) === nextNormalized
                    ? prev
                    : undefined,
                );
              }}
              className="min-w-0 rounded-lg border border-border bg-surface px-2 py-1 font-mono text-[11px] text-fg"
            />
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="team-memory-replay"
              disabled={!candidateAsOf || isFutureSelection}
              onClick={applyReplay}
            >
              {t("memoryGraph.replay.apply")}
            </Button>
            {isHistorical && (
              <Button
                type="button"
                size="sm"
                variant="primary"
                data-testid="team-memory-live"
                onClick={backToLive}
              >
                <RotateCcw size={12} />
                {t("memoryGraph.replay.backToLive")}
              </Button>
            )}
          </div>
        </div>
        {isFutureSelection && (
          <p
            role="alert"
            data-testid="team-memory-future-error"
            className="text-[11px] text-danger"
          >
            {t("memoryGraph.replay.futureError")}
          </p>
        )}
      </div>

      {isHistorical && activeAsOf && (
        <div
          role="status"
          data-testid="team-memory-history-banner"
          className="space-y-1 rounded-xl border border-amber-400/45 bg-amber-500/10 px-3 py-2 text-xs text-fg"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="font-medium">
              {t("memoryGraph.replay.bannerTitle", {
                time: formatTeamMemoryTimestamp(graph?.asOf ?? activeAsOf, displayLocale),
              })}
            </strong>
            <span className="font-mono text-[10.5px] text-muted">{graph?.asOf ?? activeAsOf}</span>
          </div>
          <p className="text-[11px] text-muted">{t("memoryGraph.replay.bannerNote")}</p>
        </div>
      )}

      {graphQuery.isError && (
        <p role="alert" className="text-xs text-danger">
          {t("memoryGraph.error")}
        </p>
      )}

      {!graphQuery.isError && graphQuery.isPending && (
        <p role="status" className="text-xs text-muted">
          {t("memoryGraph.loading")}
        </p>
      )}

      {!graphQuery.isError && graph && nodes.length === 0 && (
        <p className="rounded-xl border border-dashed border-border bg-surface-2/40 p-5 text-center text-xs text-muted">
          {t(isHistorical ? "memoryGraph.replay.empty" : "memoryGraph.empty")}
        </p>
      )}

      {!graphQuery.isError && graph && nodes.length > 0 && (
        <div
          className={`grid gap-3 ${
            selectedNode ? "xl:grid-cols-[minmax(0,1fr)_320px]" : "grid-cols-1"
          }`}
        >
          <TeamMemoryGraphCanvas
            key={`${roomId}:${memberId}:${environment}:${activeAsOf ?? "live"}`}
            nodes={nodes}
            edges={edges}
            selectedId={selectedNode?.id}
            onSelect={setSelectedId}
          />

          {selectedNode && (
            <TeamMemoryEvidenceCard
              node={selectedNode}
              nodes={nodes}
              edges={edges}
              isHistorical={isHistorical}
              onSelectNode={setSelectedId}
              onReplayBeforeReview={replayBeforeReview}
              onClose={() => setSelectedId(undefined)}
            />
          )}
        </div>
      )}
    </section>
  );
}
