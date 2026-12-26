import type { DispatchBoard, DispatchItem } from "@agentdesk/shared";
type Brief = DispatchBoard["briefs"][number];
export function suggest(question: string, briefs: Brief[]) {
  const terms = Array.from(
    new Intl.Segmenter(undefined, { granularity: "word" }).segment(question.toLowerCase()),
  )
    .filter((t) => t.isWordLike && t.segment.length >= 2)
    .map((t) => t.segment);
  const scores = briefs
    .map((brief) => ({
      brief,
      score: terms.reduce(
        (n, term) =>
          n +
          (brief.title.toLowerCase().includes(term)
            ? 3
            : brief.excerpt.toLowerCase().includes(term)
              ? 1
              : 0),
        0,
      ),
    }))
    .sort((a, b) => b.score - a.score);
  if (scores[0]?.score && scores[0].score !== scores[1]?.score) return scores[0].brief;
}

export function splitQuestions(text: string) {
  const parts = text
    .split(/[；;\n]+|(?<=[?？。])\s*|[，,]\s*(?:同时|另外|并且|以及|also\b)/iu)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length < 2) return [text.trim(), ""];
  return parts;
}

export function planItems(parts: string[], board: DispatchBoard): DispatchItem[] {
  const pool = board.listeners.map(({ id }) => {
    const runs = board.runs.filter(
      (r) => r.destination.kind === "listener" && r.destination.connectionId === id,
    );
    return {
      id,
      load: runs.filter((r) => r.status === "running" || r.status === "queued").length,
      approved: runs.filter((r) => r.status === "accepted").map((r) => r.evidence.id),
    };
  });
  const items = parts.map((question) => {
    const brief = suggest(question, board.briefs);
    return {
      question,
      connectionId: "",
      evidence: { id: brief?.id ?? "", version: brief?.version ?? 0 },
    };
  });
  pool.sort((a, b) => a.load - b.load);
  // Reassign a generalist when a later question has only one experienced listener.
  const matched = new Map<string, DispatchItem>();
  function assign(item: DispatchItem, visited: Set<string>): boolean {
    for (const p of pool) {
      if (visited.has(p.id) || !p.approved.includes(item.evidence.id)) continue;
      visited.add(p.id);
      const previous = matched.get(p.id);
      if (previous && !assign(previous, visited)) continue;
      matched.set(p.id, item);
      item.connectionId = p.id;
      return true;
    }
    return false;
  }
  for (const item of items) assign(item, new Set());
  const available = pool.filter((p) => !matched.has(p.id));
  for (const item of items) if (!item.connectionId) item.connectionId = available.shift()?.id ?? "";
  return items;
}
