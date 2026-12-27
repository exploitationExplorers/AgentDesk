import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { MemoryGraphSlice, MemoryPolicyPatch, type MemoryGraphNode } from "@agentdesk/shared";
import { request } from "../../lib/http";
import { TeamMemoryGraphCanvas } from "../team/TeamMemoryGraphCanvas";
import type { OrbitNode } from "../team/team-memory-graph-projection";
import { formatTeamMemoryTimestamp } from "../team/TeamMemoryEvidenceCard";
import { MemoryOrbits } from "../team/MemoryOrbits";

const styles: Record<MemoryGraphNode["kind"], OrbitNode["kind"]> = {
  preference: "experience",
  decision: "document",
  milestone: "delivery",
  habit: "experience",
  trigger: "relation",
  entity: "document",
  forecast: "relation",
};
async function readPersonal(signal: AbortSignal) {
  const policy = MemoryPolicyPatch.parse(
    await request<unknown>("GET", "/memories/policy", undefined, undefined, { signal }),
  );
  if (!policy.enabled) return null;
  const asOf = new Date().toISOString();
  const graph = MemoryGraphSlice.parse(
    await request<unknown>("GET", "/memory-os/graph", undefined, { asOf }, { signal }),
  );
  if (
    graph.asOf !== asOf ||
    [...graph.nodes, ...graph.hyperedges].some(
      (n) => n.scope !== "personal" || n.namespace !== "default",
    )
  )
    throw Error("PERSONAL_MEMORY_SCOPE");
  return graph;
}

export function PersonalOrbit() {
  const { t, i18n } = useTranslation("workbench");
  const { t: label } = useTranslation("team");
  const [selected, select] = useState<string>();
  const graph = useQuery({
    queryKey: ["personal-memory-space"],
    queryFn: ({ signal }) => readPersonal(signal),
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 5000,
    retry: false,
    refetchOnMount: "always",
    networkMode: "always",
  });
  const [, recheck] = useState(0);
  const data = graph.isSuccess && graph.isFetchedAfterMount ? graph.data : undefined;
  const now = Date.now();
  const nodes =
    data?.nodes.filter(
      (n) =>
        n.status === "active" &&
        Date.parse(n.validFrom) <= now &&
        (n.invalidAt === null || Date.parse(n.invalidAt) > now),
    ) ?? [];
  const expires = nodes.reduce(
    (at, n) => (n.invalidAt ? Math.min(at, Date.parse(n.invalidAt)) : at),
    Infinity,
  );
  useEffect(() => {
    if (!Number.isFinite(expires)) return;
    const timer = setTimeout(
      () => recheck((n) => n + 1),
      Math.min(2147483647, Math.max(1, expires - Date.now())),
    );
    return () => clearTimeout(timer);
  }, [expires]);
  const active = nodes.find((n) => n.id === selected);
  useEffect(() => {
    if (selected && !active) select(undefined);
  }, [active, selected]);
  const ids = new Set(nodes.map((n) => n.id));
  const edges =
    data?.hyperedges.flatMap(({ memberNodeIds: members }) => {
      const [from, ...rest] = members;
      return from && members.every((id) => ids.has(id))
        ? rest.map((to) => ({ from, to, undirected: true }))
        : [];
    }) ?? [];
  return (
    <div className="memory-flux orbit-personal">
      <div className="flux-layout">
        <div className="flux-center">
          {nodes.length ? (
            <TeamMemoryGraphCanvas
              nodes={nodes.map((n) => ({
                id: n.id,
                title: n.title,
                recordedAt: n.validFrom,
                kind: styles[n.kind],
                personalKind: n.kind,
                strength: n.strength,
                recalls: n.recallCount,
              }))}
              edges={edges}
              selectedId={active?.id}
              onSelect={select}
            />
          ) : (
            <div className="flux-map atlas-empty">
              <MemoryOrbits />
              <div className="orbit-mist relative" role="status">
                {graph.isError ? (
                  <>
                    {t("orbit.denied")}{" "}
                    <button type="button" onClick={() => void graph.refetch()}>
                      {t("orbit.retry")}
                    </button>
                  </>
                ) : data === null ? (
                  t("orbit.disabled")
                ) : data ? (
                  t("orbit.empty")
                ) : (
                  t("orbit.loading")
                )}
              </div>
            </div>
          )}
        </div>
        {active && (
          <aside
            className="flux-proof flux-glass space-y-4 p-5 wrap-anywhere"
            data-testid="personal-evidence"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs text-cyan-200">{label(`memoryAtlas.${active.kind}`)}</span>
              <button
                type="button"
                className="flux-action"
                aria-label={label("memoryGraph.closeEvidence")}
                onClick={() => select(undefined)}
              >
                <X size={14} />
              </button>
            </div>
            <h2 className="text-lg font-semibold text-cyan-100">{active.title}</h2>
            <p className="whitespace-pre-wrap text-sm">{active.content}</p>
            <p className="text-xs text-cyan-200">
              {t("orbit.recall", { count: active.recallCount })}
            </p>
            <p className="text-xs text-slate-300">
              {t("orbit.updated", {
                time: formatTeamMemoryTimestamp(active.updatedAt, i18n.language),
              })}
            </p>
          </aside>
        )}
      </div>
    </div>
  );
}
