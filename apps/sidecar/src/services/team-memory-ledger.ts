import {
  AppError,
  ErrorCode,
  TeamMemoryInsights,
  TeamMemoryInsightsInput,
  type TeamMemoryFeedback,
  type ProjectKnowledgeReference,
} from "@agentdesk/shared";
import { newId, nowIso } from "../util";
import type { BusinessDatabase } from "../db/business-database";
import type { TeamMemoryIndex } from "./team-memory-index";
import type { TeamActor, RoomRecord } from "./team-room-record";
import { requireCapability, type knowledgeAccess } from "./team-access";
import { roomKnowledge, type TeamDocuments } from "./team-knowledge-store";
import { commandView, verifyCommandSources, type Environment } from "./team-command-memory";
import type { TeamAtlasService } from "./team-atlas";
import { governanceIssues } from "./team-memory-governance";
import { formatProjectKnowledgeContext } from "./project-knowledge-context";

type Sample = {
  id: string;
  savedAt: string;
  pins: Pick<ProjectKnowledgeReference, "entryId" | "version">[];
  elapsedMs: number;
  tokens?: number;
  verdict?: TeamMemoryFeedback;
};
export type Ledger = { id: string; policy: number; samples: Sample[] };
type View = Awaited<ReturnType<typeof commandView>>;

function statistics(samples: Sample[]) {
  const elapsed = samples.map((s) => s.elapsedMs).sort((a, b) => a - b);
  const reported = samples.flatMap((s) => (s.tokens ? [s.tokens] : []));
  const count = (value: TeamMemoryFeedback) => samples.filter((s) => s.verdict === value).length;
  return {
    samples: samples.length,
    hits: samples.filter((s) => s.pins.length).length,
    correct: count("correct"),
    wrong: count("wrong"),
    missed: count("missed"),
    irrelevant: count("irrelevant"),
    p95Ms: elapsed[Math.ceil(elapsed.length * 0.95) - 1],
    usageSamples: reported.length,
    tokens: reported.length ? reported.reduce((a, b) => a + b, 0) : undefined,
  };
}

function resolvePins(view: View, sample: Sample) {
  if (sample.verdict === "wrong") return;
  const docs = sample.pins.map((pin) => view.eligible.find((entry) => entry.id === pin.entryId));
  if (!docs.length || docs.some((doc) => !doc)) return;
  const first = docs[0]!;
  const current = first.revisions.find((r) => r.version === first.approvedVersion);
  if (!current) return;
  return {
    title: current.title,
    version: current.version,
    changed: docs.some((doc, i) => doc?.approvedVersion !== sample.pins[i]?.version),
    entries: docs.filter((doc) => !!doc),
  };
}

export class TeamMemoryLedger {
  constructor(
    private business: BusinessDatabase,
    private documents: TeamDocuments,
    private authorize: ReturnType<typeof knowledgeAccess>,
    private atlas: TeamAtlasService,
    private index?: TeamMemoryIndex,
  ) {}

  scoped<T>(
    actor: TeamActor,
    environment: Environment | undefined,
    policy: number | undefined,
    operation: (
      ledger: Ledger,
      view: View,
      save: () => Promise<void>,
      store: ReturnType<typeof roomKnowledge>,
      record: RoomRecord,
    ) => Promise<T>,
  ) {
    return this.business
      .transaction(async () => {
        if (actor.deviceId || actor.kind !== "human")
          throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
        const record = await this.authorize(actor, "plan");
        requireCapability(record, actor.memberId, "knowledge");
        const revision = record.room.access?.revision ?? 0;
        const store = roomKnowledge(this.business, this.documents, record.id, false, this.index);
        const view = await commandView(
          this.atlas,
          record,
          actor,
          store,
          environment,
          policy ?? revision,
        );
        const repo = this.documents<Ledger>("team_memory_samples:" + record.id);
        const id = actor.memberId + ":" + (environment ?? "none");
        const saved = await repo.get(id);
        const ledger: Ledger =
          saved?.policy === revision ? saved : { id, policy: revision, samples: [] };
        // No questions, answers, titles or model credentials are persisted.
        return operation(
          ledger,
          view,
          async () => {
            await repo.put(ledger);
          },
          store,
          record,
        );
      })
      .immediate();
  }

  record(
    actor: TeamActor,
    environment: Environment | undefined,
    policy: number,
    sources: ProjectKnowledgeReference[],
    elapsedMs: number,
    tokens: number,
    signal: AbortSignal,
  ) {
    return this.scoped(actor, environment, policy, async (ledger, view, save) => {
      signal.throwIfAborted();
      verifyCommandSources(view, sources);
      const sampleId = newId();
      ledger.samples.unshift({
        id: sampleId,
        savedAt: nowIso(),
        elapsedMs,
        pins: sources.map(({ entryId, version }) => ({ entryId, version })),
        tokens: tokens || undefined,
      });
      ledger.samples.length = Math.min(100, ledger.samples.length);
      await save();
      signal.throwIfAborted();
      return { sampleId, ...(sources.length ? { topicId: sampleId } : {}) };
    });
  }

  resume(actor: TeamActor, environment: Environment | undefined, policy: number, id: string) {
    return this.scoped(actor, environment, policy, async (ledger, view) => {
      const sample = ledger.samples.find((s) => s.id === id);
      const current = sample && resolvePins(view, sample);
      if (!current) return;
      // Never broaden an explicit resume into a fresh search across unrelated documents.

      const context = formatProjectKnowledgeContext(
        current.entries,
        current.title,
        view.decisions,
        undefined,
        undefined,
        "pinned",
      );
      if (context && context.references.length === current.entries.length) return context;
    });
  }

  inspect(actor: TeamActor, raw: unknown) {
    const { environment, rating, withGovernance } = TeamMemoryInsightsInput.parse(raw);
    return this.scoped(actor, environment, undefined, async (ledger, view, save, store) => {
      if (rating) {
        const sample = ledger.samples.find((s) => s.id === rating.sampleId);
        if (
          !sample ||
          Boolean(sample.pins.length) !== ["correct", "wrong"].includes(rating.verdict)
        )
          throw new AppError(ErrorCode.Conflict, "TEAM_MEMORY_SAMPLE_UNAVAILABLE");
        sample.verdict = rating.verdict;
        await save();
      }
      const topics: TeamMemoryInsights["topics"] = [];
      const seen = new Set<string>();
      for (const sample of ledger.samples) {
        if (topics.length >= 6) break;
        const key = sample.pins.map((p) => p.entryId).join(":");
        if (seen.has(key)) continue;
        const current = resolvePins(view, sample);
        if (!current) continue;
        const { title, version, changed } = current;
        topics.push({ id: sample.id, title, version, changed, savedAt: sample.savedAt });
        seen.add(key);
      }
      const entries = await store.list(actor.roomId);
      const conflicts = await store.conflicts.list(actor.roomId, entries);
      return TeamMemoryInsights.parse({
        topics,
        stats: statistics(ledger.samples),
        ...governanceIssues(
          entries,
          conflicts,
          environment,
          withGovernance ? ledger.policy : undefined,
        ),
      });
    });
  }
}
