import { TeamRecallRegressionBoard } from "@agentdesk/shared";
import { issueId, type GovernanceTask, type Pin } from "./team-memory-governance";
import type { Environment, commandView } from "./team-command-memory";
import type { TeamDocuments } from "./team-knowledge-store";

type CaseView = TeamRecallRegressionBoard["cases"][number];
type State = "passed" | "failed" | "error";
type Outcome = {
  runId: string;
  testedAt: string;
  version: number;
  corpus: string;
  state: State;
  hits: Pick<Pin, "entryId" | "version">[];
};
type SavedCase = Pick<CaseView, "id" | "query" | "expectation"> & {
  entryId: string;
  result?: Outcome;
  repair?: string;
};
type Batch = {
  runId: string;
  testedAt: string;
  request: string;
  results: { id: string; state: State }[];
};
type Library = { id: string; policy: number; cases: SavedCase[]; batches: Batch[] };

// Other candidates can displace the expected hit even when its own version is unchanged.
export function recallCorpus(view: Awaited<ReturnType<typeof commandView>>) {
  const revisions = view.eligible.map(
    (entry) => [entry.id, entry.approvedVersion, entry.reviews.length] as const,
  );
  return issueId([revisions.sort(([a], [b]) => a.localeCompare(b)), view.decisions]);
}

export function caseLibrary(
  documents: TeamDocuments,
  roomId: string,
  environment: Environment | undefined,
  policy: number,
  view: Awaited<ReturnType<typeof commandView>>,
  active: Set<string>,
  corpus = recallCorpus(view),
) {
  const scope = roomId + ":" + (environment ?? "none");
  const repo = documents<Library>("team_recall_cases:" + scope);
  const pins = new Map<string, Pin>();
  for (const entry of view.eligible) {
    const doc = entry.revisions.find((rev) => rev.version === entry.approvedVersion);
    if (doc && active.has(entry.id))
      pins.set(entry.id, { entryId: entry.id, version: doc.version, title: doc.title });
  }
  return async (id: string) => {
    const saved = await repo.get(id);
    const book: Library = saved?.policy === policy ? saved : { id, policy, cases: [], batches: [] };
    const visible = () => book.cases.filter((item) => pins.has(item.entryId));
    const project = (item: SavedCase): CaseView => {
      const { id, query, expectation, result } = item;
      const source = pins.get(item.entryId)!;
      const base = { id, query, expectation, source };
      if (!result) return { ...base, state: "untested" };
      const { runId, testedAt, version } = result;
      const state = result.corpus === corpus ? result.state : "stale";
      const hits =
        state === "stale"
          ? []
          : result.hits.flatMap((hit) => {
              const pin = pins.get(hit.entryId);
              return pin?.version === hit.version ? [pin] : [];
            });
      return {
        ...base,
        state,
        result: { runId, testedAt, version, hits },
        taskId: state === "failed" ? item.repair : undefined,
      };
    };
    const ticket = (item: SavedCase) =>
      issueId([scope, policy, id, item.id, corpus, item.result?.hits]);
    function tasks(): GovernanceTask[] {
      return visible().flatMap((item) => {
        const t = project(item);
        if (!t.taskId || t.taskId !== ticket(item) || !t.result) return [];
        return [
          {
            id: t.taskId,
            kind: "regression",
            sources: [t.source],
            regression: { query: t.query, expectation: t.expectation, hits: t.result.hits },
          },
        ];
      });
    }
    function board(taskId?: string) {
      const cases = visible().map(project);
      const ids = new Set(cases.map((item) => item.id));
      const history = book.batches
        .flatMap(({ runId, testedAt, results }) => {
          const rows = results.filter((item) => ids.has(item.id));
          const count = (state: State) => rows.filter((row) => row.state === state).length;
          return rows.length
            ? [
                {
                  runId,
                  testedAt,
                  total: rows.length,
                  passed: count("passed"),
                  failed: count("failed"),
                  errors: count("error"),
                },
              ]
            : [];
        })
        .slice(0, 10);
      return TeamRecallRegressionBoard.parse({
        sources: [...pins.values()],
        cases,
        history,
        taskId,
      });
    }
    return {
      book,
      pins,
      corpus,
      project,
      visible,
      ticket,
      tasks,
      board,
      persist: () => repo.put(book),
    };
  };
}
