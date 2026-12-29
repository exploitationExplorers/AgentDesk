import {
  AppError,
  ErrorCode,
  isTeamSkillSource,
  teamExperienceSourcePrefix,
  teamExecutionText,
  type TeamGovernanceBoard,
  type ProjectKnowledgeEntry,
} from "@agentdesk/shared";
import { caseLibrary, recallCorpus } from "./team-recall-cases";
import { canRecallMemory } from "./memory-safety";
import { findings, issueId, type GovernanceTask, type Pin } from "./team-memory-governance";
import type { TeamMemoryLedger, Ledger } from "./team-memory-ledger";
import type { TeamDocuments } from "./team-knowledge-store";
import type { TeamActor } from "./team-room-record";
import type { Environment } from "./team-command-memory";

export type Proposal = TeamGovernanceBoard["proposals"][number];
export type RecordRow = Omit<Proposal, "original"> & {
  id: string;
  author: string;
  policy: number;
  stamp: string;
  testedCorpus?: string;
  decidedBy?: string;
  decidedAt?: string;
};
type Args = Parameters<Parameters<TeamMemoryLedger["scoped"]>[3]>;
export type Queue = Awaited<ReturnType<typeof governanceQueue>>;

export function changed(): never {
  throw new AppError(ErrorCode.Conflict, "TEAM_GOVERNANCE_CHANGED");
}
export function safeText(value: string) {
  if (
    !canRecallMemory(value) ||
    /session[ _-]?token/i.test(value) ||
    value.split("\n").some((line) => teamExecutionText(line.trim()) !== line.trim())
  )
    throw new AppError(ErrorCode.BadRequest, "TEAM_GOVERNANCE_UNSAFE");
}

export function governanceSources(roomId: string, entries: ProjectKnowledgeEntry[], view: Args[1]) {
  const editable = new Map(
    entries.flatMap((entry) => {
      const doc = entry.revisions.find((r) => r.version === entry.approvedVersion);
      if (
        !doc ||
        entry.withdrawnAt ||
        entry.projectId !== roomId ||
        entry.revisions.some(
          (r) => isTeamSkillSource(r.source) || r.source.startsWith(teamExperienceSourcePrefix),
        ) ||
        !canRecallMemory([doc.title, doc.content, doc.source].join("\n"))
      )
        return [];
      return [[entry.id, { entry, doc }] as const];
    }),
  );
  const active = new Set(view.eligible.filter((e) => editable.has(e.id)).map((e) => e.id));
  return { editable, active };
}

export async function governanceQueue(
  actor: TeamActor,
  environment: Environment | undefined,
  documents: TeamDocuments,
  [ledger, view, , store, record]: Args,
  withRegressions = false,
) {
  const { roomId, memberId } = actor;
  const owner = record.room.ownerId === memberId;
  const policy = ledger.policy;
  const repo = documents<RecordRow>("team_governance:" + roomId + ":" + (environment ?? "none"));
  const entries = await store.list(roomId);
  const conflicts = await store.conflicts.list(roomId, entries);
  const { editable, active } = governanceSources(roomId, entries, view);
  const current = (p: Pin) => editable.get(p.entryId)?.doc.version === p.version;
  const issues = findings(entries, conflicts, environment, policy).filter((i) =>
    i.sources.every(current),
  );
  function feedback(l: Ledger): GovernanceTask[] {
    const tasks: GovernanceTask[] = [];
    for (const s of l.samples) {
      if (s.verdict !== "wrong" && s.verdict !== "missed") continue;
      const sources = s.pins.flatMap(({ entryId, version }) => {
        const item = editable.get(entryId);
        return item && active.has(entryId) && version === item.doc.version
          ? [{ entryId, version, title: item.doc.title }]
          : [];
      });
      if (s.pins.length !== sources.length) continue;
      tasks.push({
        id: issueId([roomId, policy, l.id, s.id, s.verdict, sources]),
        kind: s.verdict,
        sampleId: s.id,
        sources,
      });
    }
    return tasks;
  }
  const tasks: GovernanceTask[] = [...feedback(ledger), ...issues];
  const corpus = withRegressions ? recallCorpus(view) : undefined;
  const casesFor = withRegressions
    ? caseLibrary(documents, roomId, environment, policy, view, active, corpus)
    : undefined;
  if (casesFor) tasks.push(...(await casesFor(memberId)).tasks());
  const rows = (await repo.list()).filter(
    (r) =>
      r.policy === policy &&
      (withRegressions || r.task.kind !== "regression") &&
      (r.author === memberId || owner) &&
      record.members.some((m) => m.id === r.author && !m.revoked),
  );
  const stamp = (entry?: ProjectKnowledgeEntry) =>
    issueId([entry?.id, entry?.approvedVersion, entry?.reviews.length, entry?.revisions.length]);
  const visible: RecordRow[] = [];
  for (const row of rows) {
    if (row.state === "approved") {
      if (!row.published || !current(row.published) || !active.has(row.published.entryId)) continue;
    } else {
      if (!row.task.sources.every(current)) continue;
      const target = row.target ? editable.get(row.target) : undefined;
      if (row.target && !target) continue;
      let valid = tasks.some((t) => t.id === row.task.id);
      if (casesFor && row.author !== memberId && row.task.kind === "regression") {
        valid = (await casesFor(row.author)).tasks().some((task) => task.id === row.task.id);
      }
      if (row.author !== memberId && row.task.sampleId) {
        const authorLedger = await documents<Ledger>("team_memory_samples:" + roomId).get(
          row.author + ":" + (environment ?? "none"),
        );
        valid =
          !!authorLedger &&
          authorLedger.policy === policy &&
          feedback(authorLedger).some((t) => t.id === row.task.id);
      }
      if (
        !valid ||
        stamp(target?.entry) !== row.stamp ||
        (row.task.kind === "missed" && row.target && !active.has(row.target))
      )
        continue;
    }
    visible.push(row);
  }
  const filterPins = (pins: Pin[]) => pins.filter((p) => editable.has(p.entryId));
  const evidence = (row: RecordRow, pins: Pin[]) =>
    row.task.regression ? pins.filter((p) => active.has(p.entryId)) : filterPins(pins);
  const outdated = (row: RecordRow) => !!row.task.regression && row.testedCorpus !== corpus;
  const board = (): TeamGovernanceBoard => {
    const proposals: Proposal[] = visible
      .map((r) => ({
        proposalId: r.id,
        task: r.task.regression
          ? {
              ...r.task,
              regression: {
                ...r.task.regression,
                hits: evidence(r, r.task.regression.hits),
              },
            }
          : r.task,
        query: r.query,
        draft: r.draft,
        target: r.target,
        original:
          r.target && r.state === "pending" ? editable.get(r.target)?.doc.content : undefined,
        state: r.state,
        createdAt: r.createdAt,
        before: evidence(r, r.before),
        after: r.after && !outdated(r) ? evidence(r, r.after) : undefined,
        published: r.published,
        passed: outdated(r) ? undefined : r.passed,
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return {
      owner,
      tasks: tasks.filter(
        (t) => !visible.some((r) => r.task.id === t.id && r.state !== "rejected"),
      ),
      proposals,
    };
  };
  return {
    board,
    repo,
    visible,
    tasks,
    active,
    editable,
    stamp,
    store,
    policy,
    view,
    filterPins,
    corpus,
  };
}
