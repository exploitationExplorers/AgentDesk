import {
  AppError,
  ErrorCode,
  TeamRecallRegressionInput,
  type TeamRecallRegressionBoard,
} from "@agentdesk/shared";
import { newId, nowIso } from "../util";
import { withAbort } from "./public-fetch";
import { rankCommand } from "./team-command-memory";
import { recallQuery } from "./team-conversation-routing";
import { changed, governanceSources, safeText, type Queue } from "./team-governance-queue";
import type { TeamDocuments } from "./team-knowledge-store";
import { issueId, type Pin } from "./team-memory-governance";
import type { TeamMemoryLedger } from "./team-memory-ledger";
import type { TeamMemoryIndex } from "./team-memory-index";
import type { TeamActor } from "./team-room-record";
import { caseLibrary } from "./team-recall-cases";

type Library = Awaited<ReturnType<ReturnType<typeof caseLibrary>>>;
type Batch = Extract<TeamRecallRegressionInput, { action: "run" }>;

async function edit(library: Library, input: Exclude<TeamRecallRegressionInput, Batch>) {
  const { book, pins, visible, board } = library;
  if (input.action === "list") return board();
  let taskId: string | undefined;
  if (input.action === "save") {
    const { entryId, query, expectation, expectedVersion } = input;
    safeText(query);
    if (!recallQuery(query) || [...query].some((char) => char.charCodeAt(0) < 32))
      throw new AppError(ErrorCode.BadRequest, "TEAM_GOVERNANCE_UNSAFE");
    if (pins.get(entryId)?.version !== expectedVersion) changed();
    const found = book.cases.find((c) => c.entryId === entryId && c.query === query);
    if (found) {
      if (found.expectation !== expectation) changed();
      return board();
    }
    if (book.cases.length >= 24) changed();
    book.cases.unshift({ id: newId(), entryId, query, expectation });
  } else {
    const item = visible().find((c) => c.id === input.caseId) ?? changed();
    if (input.action === "remove") {
      book.cases = book.cases.filter((c) => c !== item);
      for (const batch of book.batches)
        batch.results = batch.results.filter((row) => row.id !== item.id);
    } else {
      if (item.result?.runId !== input.runId || library.project(item).state !== "failed") changed();
      taskId = library.ticket(item);
      item.repair = taskId;
    }
  }
  await library.persist();
  return board(taskId);
}

function select(library: Library, input: Batch) {
  const { book, visible, corpus } = library;
  const request = issueId([input.caseIds?.slice().sort()]);
  const previous = book.batches.find((row) => row.runId === input.runId);
  if (previous && previous.request !== request) changed();
  const cases = visible().filter((item) => !input.caseIds || input.caseIds.includes(item.id));
  if (!previous && (!cases.length || (input.caseIds && input.caseIds.length !== cases.length)))
    changed();
  return { cases, request, previous, stamp: issueId([corpus, cases]) };
}

function record(
  library: Library,
  input: Batch,
  stamp: string,
  answers: Map<string, Pin[] | undefined>,
) {
  const { book, corpus, pins, ticket } = library;
  const selected = select(library, input);
  if (selected.previous) return false;
  if (selected.stamp !== stamp) changed();
  const testedAt = nowIso();
  const { runId } = input;
  const results = selected.cases.map((item) => {
    const version = pins.get(item.entryId)?.version ?? changed();
    const answer = answers.get(item.query);
    const hits = (answer ?? []).flatMap(({ entryId, version }) => {
      const pin = pins.get(entryId);
      if (!pin) return [];
      if (pin.version !== version) changed();
      return [{ entryId, version }];
    });
    const matched = hits.some((pin) => pin.entryId === item.entryId);
    item.result = {
      runId,
      testedAt,
      version,
      corpus,
      hits,
      state: !answer ? "error" : matched === (item.expectation === "include") ? "passed" : "failed",
    };
    if (item.result.state !== "failed" || item.repair !== ticket(item)) delete item.repair;
    return { id: item.id, state: item.result.state };
  });
  book.batches.unshift({ runId, testedAt, request: selected.request, results });
  book.batches.length = Math.min(100, book.batches.length);
  return true;
}

export class TeamRecallRegression {
  constructor(
    private ledger: TeamMemoryLedger,
    private documents: TeamDocuments,
    private index?: TeamMemoryIndex,
  ) {}

  async run(
    actor: TeamActor,
    raw: unknown,
    signal: AbortSignal,
  ): Promise<TeamRecallRegressionBoard> {
    const input = TeamRecallRegressionInput.parse(raw);
    const { environment } = input;
    const revoke = new AbortController();
    const deadline = AbortSignal.any([signal, revoke.signal, AbortSignal.timeout(60000)]);
    let policy: number | undefined;
    const scoped = <T>(operation: (state: Library, view: Queue["view"]) => Promise<T>) =>
      this.ledger.scoped(actor, environment, policy, async (ledger, view, _, store) => {
        deadline.throwIfAborted();
        policy = ledger.policy;
        const entries = await store.list(actor.roomId);
        const { active } = governanceSources(actor.roomId, entries, view);
        const casesFor = caseLibrary(
          this.documents,
          actor.roomId,
          environment,
          policy,
          view,
          active,
        );
        const library = await casesFor(actor.memberId);
        if (input.action === "save") {
          // Withdrawal is permanent. Temporarily expired or disputed targets may return.
          const withdrawn = new Set(entries.filter((e) => e.withdrawnAt).map((e) => e.id));
          library.book.cases = library.book.cases.filter((item) => !withdrawn.has(item.entryId));
        }
        const result = await operation(library, view);
        deadline.throwIfAborted();
        return result;
      });
    if (input.action !== "run") return scoped((library) => edit(library, input));
    const batch = await scoped(async (library) => select(library, input));
    if (batch.previous) return scoped(async (library) => library.board());
    const current = () =>
      scoped(async (library, view) => {
        const selected = select(library, input);
        if (!selected.previous && selected.stamp !== batch.stamp) changed();
        return { view, done: !!selected.previous };
      });
    // No external I/O while the ledger transaction is open. Cancel stalled ranks on revocation.
    let checking = false;
    const timer = setInterval(() => {
      if (checking) return;
      checking = true;
      void current()
        .catch((error) => revoke.abort(error))
        .finally(() => {
          checking = false;
        });
    }, 400);
    const answers = new Map<string, Pin[] | undefined>();
    try {
      for (const { query } of batch.cases) {
        if (answers.has(query)) continue;
        const { view, done } = await current();
        if (done) break;
        try {
          const result = await withAbort(
            rankCommand(
              async () => view,
              this.index,
              actor.roomId,
              query,
              undefined,
              deadline,
              true,
            ),
            deadline,
          );
          answers.set(
            query,
            result?.references.map(({ entryId, version, title }) => ({
              entryId,
              version,
              title,
            })) ?? [],
          );
        } catch (error) {
          deadline.throwIfAborted();
          if (!(error instanceof AppError) || error.code !== ErrorCode.ProviderUnavailable)
            throw error;
          answers.set(query, undefined);
        }
      }
    } finally {
      clearInterval(timer);
    }
    return scoped(async (library) => {
      if (record(library, input, batch.stamp, answers)) await library.persist();
      return library.board();
    });
  }
}
