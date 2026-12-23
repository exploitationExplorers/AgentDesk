import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { RefreshCw, Sparkles } from "lucide-react";
import {
  TeamMemoryGraph as TeamMemoryGraphSchema,
  TeamMemoryRecallInput,
  type TeamMemoryGraph as TeamMemoryGraphData,
} from "@agentdesk/shared";
import { Button } from "@agentdesk/ui";
import { teamRequest } from "./team-api";
import { TeamMemoryEvidenceCard } from "./TeamMemoryEvidenceCard";
import { TeamMemoryGraphCanvas } from "./TeamMemoryGraphCanvas";

interface TeamMemoryGraphProps {
  roomId: string;
  memberId: string;
  token: string;
}

type TeamEnv = TeamMemoryRecallInput["environment"];
const ENVS: readonly TeamEnv[] = ["development", "test", "production"];

export function TeamMemoryGraph({ roomId, memberId, token }: TeamMemoryGraphProps) {
  const { t } = useTranslation("team");
  const queryClient = useQueryClient();
  const [environment, setEnvironment] = useState<TeamEnv>("development");
  const [selectedId, setSelectedId] = useState<string>();

  const queryKey = ["team", roomId, memberId, "knowledge", "memory-graph", environment] as const;

  useEffect(() => {
    setSelectedId(undefined);
    return () => {
      queryClient.removeQueries({
        queryKey: ["team", roomId, memberId, "knowledge", "memory-graph"],
      });
    };
  }, [roomId, memberId, environment, queryClient]);

  const graphQuery = useQuery({
    queryKey,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ environment });
      const parsed = TeamMemoryGraphSchema.parse(
        await teamRequest<unknown>(`/memory/graph?${params}`, token, undefined, signal),
      );
      if (parsed.roomId !== roomId || parsed.environment !== environment) {
        throw new Error("TEAM_MEMORY_GRAPH_SCOPE_MISMATCH");
      }
      return parsed;
    },
  });

  const graph: TeamMemoryGraphData | undefined =
    !graphQuery.isError &&
    graphQuery.data?.roomId === roomId &&
    graphQuery.data?.environment === environment
      ? graphQuery.data
      : undefined;

  const nodes = useMemo(() => graph?.nodes ?? [], [graph]);
  const edges = useMemo(() => graph?.edges ?? [], [graph]);
  const selectedNode = useMemo(
    () => (selectedId ? nodes.find((node) => node.id === selectedId) : undefined),
    [nodes, selectedId],
  );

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
            {graph?.truncated && (
              <span className="rounded-full border border-amber-400/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-300">
                {t("memoryGraph.truncated")}
              </span>
            )}
          </h3>
          <p className="mt-0.5 text-xs text-muted">{t("memoryGraph.description")}</p>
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
          {t("memoryGraph.empty")}
        </p>
      )}

      {!graphQuery.isError && graph && nodes.length > 0 && (
        <div
          className={`grid gap-3 ${
            selectedNode ? "xl:grid-cols-[minmax(0,1fr)_320px]" : "grid-cols-1"
          }`}
        >
          <TeamMemoryGraphCanvas
            key={`${roomId}:${memberId}:${environment}`}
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
              onSelectNode={setSelectedId}
              onClose={() => setSelectedId(undefined)}
            />
          )}
        </div>
      )}
    </section>
  );
}
