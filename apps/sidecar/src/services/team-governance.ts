import { AppError, ErrorCode, TeamGovernanceInput, TeamGovernanceBoard } from "@agentdesk/shared";
import { newId, nowIso } from "../util";
import type { knowledgeAccess } from "./team-access";
import type { TeamActor } from "./team-room-record";
import type { TeamDocuments } from "./team-knowledge-store";
import type { TeamMemoryLedger } from "./team-memory-ledger";
import type { TeamMemoryIndex } from "./team-memory-index";
import { TeamRecallRegression } from "./team-recall-regression";
import { rankCommand } from "./team-command-memory";
import { withAbort } from "./public-fetch";
import {
  changed,
  governanceQueue,
  safeText,
  type Queue,
  type Proposal,
  type RecordRow,
} from "./team-governance-queue";
import type { Pin } from "./team-memory-governance";

export type DraftGenerator = (
  query: string,
  original: string | undefined,
  signal: AbortSignal,
) => Promise<Proposal["draft"]>;
type Focus = Extract<TeamGovernanceInput, { action: "preview" | "submit" }>;

function focus(q: Queue, input: Focus, before: Pin[]) {
  const task = q.tasks.find((t) => t.id === input.id) ?? changed();
  if (q.visible.some((r) => r.task.id === task.id && r.state === "approved")) changed();
  const target = input.target;
  if (
    task.kind === "regression" &&
    (input.query !== task.regression?.query ||
      !input.expectedVersion ||
      target !== task.sources[0]?.entryId)
  )
    changed();
  const choices = task.kind === "missed" ? before : task.sources;
  if (target ? !choices.some((p) => p.entryId === target) : task.kind !== "missed") changed();
  const data = target ? (q.editable.get(target) ?? changed()) : undefined;
  if (input.expectedVersion !== undefined && data?.doc.version !== input.expectedVersion) changed();
  if (task.kind === "missed" && target && input.expectedVersion === undefined) changed();
  if (data && data.entry.revisions.at(-1)?.version !== data.doc.version) changed();
  if (input.action === "preview" && input.generate) {
    if (task.kind === "conflict" || task.kind === "expired" || (target && !q.active.has(target)))
      changed();
    if (data) safeText(data.doc.content);
  }
  return { task, original: data?.doc.content, stamp: q.stamp(data?.entry) };
}

function rowFor(q: Queue, id: string) {
  return q.visible.find((p) => p.id === id) ?? changed();
}

async function publish(q: Queue, row: RecordRow, actor: TeamActor) {
  const data = row.target ? (q.editable.get(row.target) ?? changed()) : undefined;
  const input = { ...row.draft, source: data?.doc.source ?? "governance/" + row.id + ".md" };
  const room = actor.roomId;
  const entry = data
    ? await q.store.revise(room, data.entry.id, { ...input, expectedVersion: data.doc.version })
    : await q.store.create(room, input);
  const latest = entry.revisions.at(-1) ?? changed();
  await q.store.approve(room, entry.id, {
    version: latest.version,
    expectedLatestVersion: latest.version,
    expectedReviewCount: entry.reviews.length,
  });
  row.published = { entryId: entry.id, version: latest.version, title: latest.title };
  row.state = "approved";
}

export class TeamGovernance {
  readonly regressions: TeamRecallRegression;
  constructor(
    private ledger: TeamMemoryLedger,
    private documents: TeamDocuments,
    private authorize: ReturnType<typeof knowledgeAccess>,
    private index?: TeamMemoryIndex,
  ) {
    this.regressions = new TeamRecallRegression(ledger, documents, index);
  }

  async run(
    actor: TeamActor,
    raw: unknown,
    signal: AbortSignal,
    generate?: DraftGenerator,
  ): Promise<TeamGovernanceBoard> {
    const input = TeamGovernanceInput.parse(raw);
    const { environment } = input;
    const revoke = new AbortController();
    const deadline = AbortSignal.any([signal, revoke.signal, AbortSignal.timeout(45000)]);
    let policy: number | undefined;
    let testedCorpus: string | undefined;
    const scoped = <T>(fn: (q: Queue) => Promise<T>) =>
      this.ledger.scoped(actor, environment, policy, async (...args) => {
        deadline.throwIfAborted();
        const q = await governanceQueue(
          actor,
          environment,
          this.documents,
          args,
          input.withRegressions,
        );
        policy = q.policy;
        if (testedCorpus && testedCorpus !== q.corpus) changed();
        const result = await fn(q);
        deadline.throwIfAborted();
        return result;
      });
    const list = () => scoped(async (q) => TeamGovernanceBoard.parse(q.board()));
    if (input.action === "list") return list();
    const rank = async (query: string, strict = false) => {
      const read = () =>
        scoped(async (q) => {
          if (strict) testedCorpus = q.corpus ?? changed();
          return q.view;
        });
      const result = await withAbort(
        rankCommand(read, this.index, actor.roomId, query, undefined, deadline, strict),
        deadline,
      );
      return (
        result?.references.map(({ entryId, title, version }) => ({ entryId, title, version })) ?? []
      );
    };
    if (input.action === "preview" || input.action === "submit") {
      safeText(input.query);
      const strict =
        input.withRegressions &&
        (await scoped(async (q) =>
          q.tasks.some((t) => t.id === input.id && t.kind === "regression"),
        ));
      const before = await rank(input.query, strict);
      const inspect = () =>
        scoped(async (q) => {
          const pins = q.filterPins(before);
          if (
            pins.some(
              (p) =>
                !q.active.has(p.entryId) || q.editable.get(p.entryId)?.doc.version !== p.version,
            )
          )
            changed();
          const selected = focus(q, input, pins);
          if (input.action === "submit") {
            const { draft, target, query } = input;
            safeText(draft.title);
            safeText(draft.content);
            const active = q.visible.find(
              (row) => row.task.id === input.id && row.state === "pending",
            );
            if (active) {
              if (
                active.author !== actor.memberId ||
                active.query !== query ||
                active.target !== target ||
                active.draft.title !== draft.title ||
                active.draft.content !== draft.content
              )
                changed();
            } else {
              const id = newId();
              await q.repo.put({
                id,
                proposalId: id,
                policy: q.policy,
                author: actor.memberId,
                task: selected.task,
                target,
                query,
                draft,
                state: "pending",
                stamp: selected.stamp,
                before: pins,
                createdAt: nowIso(),
              });
            }
          }
          return { board: q.board(), original: selected.original, pins, stamp: selected.stamp };
        });
      const initial = await inspect();
      if (input.action === "submit") return list();
      if (!input.generate)
        return TeamGovernanceBoard.parse({
          ...initial.board,
          preview: { before: initial.pins, original: initial.original },
        });
      if (!generate) throw new AppError(ErrorCode.ProviderUnavailable, "TEAM_PLANNER_UNAVAILABLE");
      const validate = async () => {
        const result = await inspect();
        if (result.stamp !== initial.stamp) changed();
        return result;
      };
      let checking = false;
      const timer = setInterval(() => {
        if (checking) return;
        checking = true;
        void validate()
          .catch((error) => revoke.abort(error))
          .finally(() => {
            checking = false;
          });
      }, 500);
      try {
        const suggested = await withAbort(
          generate(input.query, initial.original, deadline),
          deadline,
        );
        safeText(suggested.title);
        safeText(suggested.content);
        const current = await validate();
        return TeamGovernanceBoard.parse({
          ...current.board,
          preview: { suggested, original: current.original, before: current.pins },
        });
      } finally {
        clearInterval(timer);
      }
    }
    const { proposalId, action } = input;
    const request = await scoped(async (q) => {
      const row = rowFor(q, proposalId);
      const test = { query: row.query, strict: row.task.kind === "regression" };
      if (action === "retest") {
        if (row.state !== "approved") changed();
        return test;
      }
      await this.authorize(actor, "approve");
      if (row.state !== "pending") changed();
      if (action === "approve") await publish(q, row, actor);
      else row.state = "rejected";
      row.decidedAt = nowIso();
      row.decidedBy = actor.memberId;
      await q.repo.put(row);
      return action === "approve" ? test : undefined;
    });
    if (!request) return list();
    // Ranking uses the same model index as chat, outside the approval transaction.
    const after = await rank(request.query, request.strict);
    return scoped(async (q) => {
      const row = rowFor(q, proposalId);
      const published = row.published ?? changed();
      if (request.strict) row.testedCorpus = testedCorpus;
      row.after = q.filterPins(after);
      if (
        row.after.some(
          (p) => !q.active.has(p.entryId) || q.editable.get(p.entryId)?.doc.version !== p.version,
        )
      )
        changed();
      const found = row.after.some(
        (p) => p.entryId === published.entryId && p.version === published.version,
      );
      row.passed = row.task.regression?.expectation === "exclude" ? !found : found;
      await q.repo.put(row);
      return TeamGovernanceBoard.parse(q.board());
    });
  }
}
