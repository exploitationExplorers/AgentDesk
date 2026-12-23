import type {
  MemoryEpisode,
  MemoryGraphNode,
  MemoryPyramidLevel,
  MemoryOsScope,
} from "@agentdesk/shared";
import type { MemoryOsLifecycleStore } from "./memory-os-lifecycle-store";
import { sanitizeMemory } from "./memory-os-policy";
import type { MemoryUndo } from "./memory-os-undo";

function periods(timestamp: string) {
  const date = new Date(timestamp);
  const year = timestamp.slice(0, 4);
  const quarter = `${year}-Q${1 + Math.floor(date.getUTCMonth() / 3)}`;
  // Thursday determines the ISO week-year, including the first days of January.
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
  const isoYear = date.getUTCFullYear();
  const week = 1 + Math.floor((date.getTime() - Date.UTC(isoYear, 0, 1)) / (7 * 86400000));
  return {
    day: timestamp.slice(0, 10),
    week: `${isoYear}-W${String(week).padStart(2, "0")}`,
    month: timestamp.slice(0, 7),
    quarter,
    year,
  };
}

// Weeks overlap calendar months. Both point at days so a month never inherits another month's evidence.
const levels = [
  "day",
  "week",
  "month",
  "quarter",
  "year",
] as const satisfies readonly MemoryPyramidLevel[];
const children = {
  day: null,
  week: "day",
  month: "day",
  quarter: "month",
  year: "quarter",
} as const;

export function rollupEpisodes(
  lifecycle: MemoryOsLifecycleStore,
  undo: MemoryUndo,
  episodes: MemoryEpisode[],
  pending: MemoryEpisode[],
) {
  const changed = new Set(pending.flatMap((event) => Object.values(periods(event.createdAt))));
  const sources = episodes.map((event) => ({ event, keys: periods(event.createdAt) }));
  const first = pending[0];
  if (!first) return 0;
  const { scope, namespace } = first;
  const existing = lifecycle.raw.prepare<[string, string, string], { id: string }>(
    "SELECT id FROM memory_os_pyramid WHERE scope=? AND namespace=? AND period_key=?",
  );
  const ids = new Map<string, string>();
  const lookup = (key: string) => ids.get(key) ?? existing.get(scope, namespace, key)?.id;
  for (const level of levels) {
    const groups = new Map<string, typeof sources>();
    for (const source of sources) {
      const key = source.keys[level];
      if (!changed.has(key)) continue;
      const group = groups.get(key) ?? [];
      group.push(source);
      groups.set(key, group);
    }
    for (const [periodKey, group] of groups) {
      const child = children[level];
      const childKeys = child ? [...new Set(group.map((source) => source.keys[child]))] : [];
      const childIds = childKeys.flatMap((key) => lookup(key) ?? []);
      const summary = summarizeSources(group.slice(0, 8).map(({ event }) => event));
      const id = undo.track(
        "memory_os_pyramid",
        lookup(periodKey),
        () =>
          lifecycle.upsertPyramidNode({
            scope,
            namespace,
            level,
            periodKey,
            title: periodKey,
            summary,
            childIds,
            sourceEpisodeIds: group.map((source) => source.event.id),
          }).id,
      );
      ids.set(periodKey, id);
    }
  }
  return ids.size;
}

type SummarySource = Pick<MemoryEpisode, "sourceAgent" | "content">;

function summarizeSources(sources: SummarySource[]) {
  return sources
    .map((source) => `[${source.sourceAgent}] ${source.content.slice(0, 140)}`)
    .join(" · ");
}

// Keep the original rollups for undo. A live view must also honor edits and
// expiry between consolidations, including records archived by automatic decay.
export function currentPyramid(
  lifecycle: MemoryOsLifecycleStore,
  scope: MemoryOsScope,
  namespace: string,
  activeNodes: MemoryGraphNode[],
) {
  const pyramid = lifecycle.listPyramid(scope, namespace);
  if (!pyramid.length) return pyramid;
  const liveSources = new Set(
    activeNodes.filter((node) => node.sourceEpisodeId).map((node) => node.id),
  );
  const links = lifecycle.raw
    .prepare<[string, string], { nodeId: string; episodeId: string }>(
      `
    SELECT link.node_id AS nodeId, link.episode_id AS episodeId
    FROM memory_os_episodes episode JOIN memory_os_evidence link ON link.episode_id = episode.id
    WHERE episode.scope=? AND episode.namespace=?`,
    )
    .iterate(scope, namespace);
  const retired = new Set<string>();
  for (const link of links) if (!liveSources.has(link.nodeId)) retired.add(link.episodeId);
  if (!retired.size) return pyramid;

  const source = lifecycle.raw.prepare<[string, string, string], SummarySource>(`
    SELECT source_agent AS sourceAgent, content FROM memory_os_episodes
    WHERE id=? AND scope=? AND namespace=?`);
  const hidden = new Set<string>();
  const visible = pyramid.flatMap((period) => {
    const sourceEpisodeIds = period.sourceEpisodeIds.filter((id) => !retired.has(id));
    if (sourceEpisodeIds.length === period.sourceEpisodeIds.length) return [period];
    const sources = sourceEpisodeIds
      .slice(0, 8)
      .flatMap((id) => source.get(id, scope, namespace) ?? []);
    if (!sources.length) {
      hidden.add(period.id);
      return [];
    }
    return [{ ...period, sourceEpisodeIds, summary: sanitizeMemory(summarizeSources(sources)) }];
  });
  return visible.map((period) => ({
    ...period,
    childIds: period.childIds.filter((id) => !hidden.has(id)),
  }));
}
