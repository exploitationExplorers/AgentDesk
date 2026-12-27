import { ExperienceImpactButton } from "./ExperienceImpactButton";
import type { MemoryBookmark } from "./use-team-project-view";
import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { History, Maximize2, Minimize2, RefreshCw, RotateCcw, Sparkles } from "lucide-react";
import {
  TeamMemoryGraph as TeamMemoryGraphSchema,
  TeamMemoryGraphRequest,
  TeamMemoryRecallInput,
  type TeamMemoryGraph as TeamMemoryGraphData,
  type TeamMemoryGraphNode,
  type TeamDetail,
} from "@agentdesk/shared";
import { Button } from "@agentdesk/ui";
import { teamRequest } from "./team-api";
import { formatTeamMemoryTimestamp } from "./TeamMemoryEvidenceCard";
import { TeamMemorySpace } from "./TeamMemorySpace";
import "./memory-flux.css";

interface TeamMemoryGraphProps {
  team: TeamDetail;
  restore?: MemoryBookmark;
  locateMessage: (id: string, bookmark: MemoryBookmark) => void;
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

export function TeamMemoryGraph({
  restore,
  team,
  locateMessage,
  roomId,
  memberId,
  token,
}: TeamMemoryGraphProps) {
  const { t, i18n } = useTranslation("team");
  const displayLocale = i18n.resolvedLanguage || i18n.language;
  const surface = useRef<HTMLDialogElement>(null);
  const camera = useRef(restore?.camera);
  const saveCamera = useCallback((value: MemoryBookmark["camera"]) => {
    camera.current = value;
  }, []);
  const [expanded, setExpanded] = useState(restore?.expanded ?? false);
  useEffect(() => {
    const el = surface.current;
    if (!restore || !el) return;
    setExpanded(restore.expanded);
    if (restore.expanded) {
      el.close();
      el.showModal();
    } else el.scrollIntoView({ block: "nearest" });
  }, [restore]);
  function resizeSpace() {
    const el = surface.current;
    if (!el) return;
    el.close();
    if (expanded) el.show();
    else el.showModal();
    setExpanded(!expanded);
  }
  const [environment, setEnvironment] = useState<TeamEnv>(restore?.environment ?? "development");
  const [asOfInput, setAsOfInput] = useState(
    restore?.asOf ? toLocalSecondsInput(restore.asOf) : "",
  );
  const [preciseDraft, setPreciseDraft] = useState<{ input: string; iso: string } | undefined>(
    restore?.asOf ? { input: asOfInput, iso: restore.asOf } : undefined,
  );
  const [activeAsOf, setActiveAsOf] = useState<string | undefined>(restore?.asOf);
  const [track, setTrack] = useState<{ taskId?: string; times?: string[] } | undefined>(
    restore?.asOf && restore.taskId && !restore.selected ? { taskId: restore.taskId } : undefined,
  );
  const [selection, setSelection] = useState(restore?.selected);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isHistorical = Boolean(activeAsOf);
  const restoredId = restore?.selected?.id;
  const focusEntryId =
    restore?.environment === environment &&
    !restore.taskId &&
    restore.asOf === activeAsOf &&
    restoredId?.startsWith("entry:")
      ? TeamMemoryGraphRequest.shape.focusEntryId.safeParse(restoredId.slice(6)).data
      : undefined;
  const scope = ["team", roomId, memberId, "knowledge", "memory-graph"] as const;
  const queryKey = [...scope, environment, activeAsOf ?? "live", focusEntryId] as const;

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
      if (focusEntryId) params.set("focusEntryId", focusEntryId);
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
    if (graphQuery.isError) {
      setSelection(undefined);
      setTrack(undefined);
    }
  }, [graphQuery.isError]);

  const graph: TeamMemoryGraphData | undefined =
    graphQuery.isFetchedAfterMount &&
    !graphQuery.isError &&
    graphQuery.data?.roomId === roomId &&
    graphQuery.data?.environment === environment &&
    (activeAsOf ? graphQuery.data?.asOf === activeAsOf : graphQuery.data?.asOf === undefined)
      ? graphQuery.data
      : undefined;

  const selectedId = graph?.nodes.find(
    (n) =>
      n.id === selection?.id &&
      n.version === selection.version &&
      n.recordedAt === selection.recordedAt,
  )?.id;
  useEffect(() => {
    if (graph && selection && !selectedId) setSelection(undefined);
  }, [graph, selection, selectedId]);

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
    setSelection(undefined);
    if (activeAsOf === candidateAsOf) {
      void graphQuery.refetch();
      return;
    }
    setTrack(undefined);
    setActiveAsOf(candidateAsOf);
  }

  function backToLive() {
    setTrack(undefined);
    setSelection(undefined);
    setActiveAsOf(undefined);
    setAsOfInput("");
    setPreciseDraft(undefined);
    setNowMs(Date.now());
  }

  function replayBeforeReview(node: TeamMemoryGraphNode) {
    const ms = Date.parse(node.recordedAt);
    if (Number.isNaN(ms)) return;
    const beforeIso = new Date(ms - 1).toISOString();
    seek(beforeIso);
  }
  function seek(beforeIso: string, taskId?: string, times?: string[]) {
    setTrack(times ? { taskId, times } : undefined);
    const localInput = toLocalSecondsInput(beforeIso);
    setSelection(undefined);
    setActiveAsOf(beforeIso);
    setAsOfInput(localInput);
    setPreciseDraft({ input: localInput, iso: beforeIso });
    setNowMs(Date.now());
  }

  return (
    <dialog
      open
      ref={surface}
      onCancel={(e) => {
        e.preventDefault();
        if (expanded) resizeSpace();
      }}
      data-testid="team-memory-graph"
      aria-label={t("memoryGraph.title")}
      className="memory-flux grid min-w-0 gap-3"
    >
      <div className="flux-header flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex flex-wrap items-center gap-2 text-lg font-semibold text-slate-100">
            <Sparkles size={16} className="shrink-0 text-cyan-200" />
            <span>{t("memoryGraph.title")}</span>
            <span className="text-xs text-cyan-100/70">{team.room.name}</span>
            {isHistorical && (
              <span className="rounded-full border border-amber-400/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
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
            <p className="mt-0.5 text-xs text-slate-300">{t("memoryGraph.description")}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="flux-action"
            aria-label={t(expanded ? "memoryGraph.collapse" : "memoryGraph.expand")}
            data-testid="memory-expand"
            onClick={resizeSpace}
          >
            {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
          {!activeAsOf && environment === "development" && (
            <ExperienceImpactButton team={team} token={token} seek={seek} />
          )}
          <select
            data-testid="team-memory-environment"
            aria-label={t("memoryGraph.environment")}
            value={environment}
            onChange={(event) => {
              setTrack(undefined);
              setEnvironment(TeamMemoryRecallInput.shape.environment.parse(event.target.value));
              setSelection(undefined);
            }}
            className="rounded-lg border border-border bg-surface-2 px-2.5 py-1.5 text-xs text-slate-100"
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
      <div className="flux-picker text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-slate-300">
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
              className="min-w-0 rounded-lg border border-border bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-100"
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
            className="text-[11px] text-amber-200"
          >
            {t("memoryGraph.replay.futureError")}
          </p>
        )}
      </div>

      {isHistorical && activeAsOf && (
        <div
          role="status"
          data-testid="team-memory-history-banner"
          className="space-y-1 rounded-xl border border-amber-400/45 bg-amber-500/10 px-3 py-2 text-xs text-slate-100"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="font-medium">
              {t("memoryGraph.replay.bannerTitle", {
                time: formatTeamMemoryTimestamp(graph?.asOf ?? activeAsOf, displayLocale),
              })}
            </strong>
            <span className="font-mono text-[10.5px] text-slate-300">
              {graph?.asOf ?? activeAsOf}
            </span>
          </div>
          <p className="text-[11px] text-slate-300">{t("memoryGraph.replay.bannerNote")}</p>
        </div>
      )}

      {graphQuery.isError && (
        <p role="alert" className="text-xs text-danger">
          {t("memoryGraph.error")}
        </p>
      )}

      {!graphQuery.isError && graphQuery.isPending && (
        <p role="status" className="text-xs text-slate-300">
          {t("memoryGraph.loading")}
        </p>
      )}

      {graph && (
        <TeamMemorySpace
          key={environment}
          team={team}
          token={token}
          graph={graph}
          selectedId={selectedId}
          track={track}
          select={(id) => {
            setTrack(undefined);
            const node = graph.nodes.find((n) => n.id === id);
            setSelection(
              node
                ? { id: node.id, version: node.version, recordedAt: node.recordedAt }
                : undefined,
            );
          }}
          seek={seek}
          before={replayBeforeReview}
          camera={restore?.camera}
          saveCamera={saveCamera}
          locateMessage={(id, taskId) =>
            locateMessage(id, {
              environment,
              taskId,
              asOf: activeAsOf,
              selected: selectedId ? selection : undefined,
              expanded,
              camera: camera.current,
            })
          }
        />
      )}
    </dialog>
  );
}
