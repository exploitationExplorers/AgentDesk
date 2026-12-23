import { z } from "zod";

export const MemoryOsScope = z.enum(["personal", "team_project"]);
export type MemoryOsScope = z.infer<typeof MemoryOsScope>;

export const MemoryPyramidLevel = z.enum(["episode", "day", "week", "month", "quarter", "year"]);
export type MemoryPyramidLevel = z.infer<typeof MemoryPyramidLevel>;

export const MemoryGraphNodeKind = z.enum([
  "preference",
  "decision",
  "milestone",
  "habit",
  "trigger",
  "entity",
  "forecast",
]);
export type MemoryGraphNodeKind = z.infer<typeof MemoryGraphNodeKind>;

export const MemoryGraphNodeStatus = z.enum(["candidate", "active", "archived", "superseded"]);
export type MemoryGraphNodeStatus = z.infer<typeof MemoryGraphNodeStatus>;

const ScopeInput = z.object({
  scope: MemoryOsScope.default("personal"),
  namespace: z.string().trim().min(1).max(128).default("default"),
});

export const MemoryEpisodeInput = ScopeInput.extend({
  sourceAgent: z.string().trim().min(1).max(80).default("agentdesk"),
  conversationId: z.string().trim().max(128).optional(),
  content: z.string().trim().min(1).max(16_000),
});
export type MemoryEpisodeInput = z.infer<typeof MemoryEpisodeInput>;

export const MemoryEpisode = z.object({
  id: z.string().min(1),
  scope: MemoryOsScope,
  namespace: z.string().min(1),
  sourceAgent: z.string().min(1),
  conversationId: z.string().nullable(),
  content: z.string(),
  createdAt: z.string(),
});
export type MemoryEpisode = z.infer<typeof MemoryEpisode>;

export const MemoryPyramidNode = z.object({
  id: z.string().min(1),
  scope: MemoryOsScope,
  namespace: z.string().min(1),
  level: MemoryPyramidLevel,
  periodKey: z.string().min(1),
  title: z.string().min(1),
  summary: z.string(),
  childIds: z.array(z.string()),
  sourceEpisodeIds: z.array(z.string()),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type MemoryPyramidNode = z.infer<typeof MemoryPyramidNode>;

export const MemoryGraphNodeInput = ScopeInput.extend({
  kind: MemoryGraphNodeKind,
  title: z.string().trim().min(1).max(160),
  content: z.string().trim().min(1).max(2000),
  triggerPhrase: z.string().trim().min(1).max(80).optional(),
  pinned: z.boolean().default(false),
  sourceEpisodeId: z.string().trim().min(1).max(128).optional(),
  validFrom: z.string().datetime({ offset: true }).optional(),
  invalidAt: z.string().datetime({ offset: true }).nullable().optional(),
});
export type MemoryGraphNodeInput = z.infer<typeof MemoryGraphNodeInput>;

export const MemoryGraphNode = z.object({
  id: z.string().min(1),
  scope: MemoryOsScope,
  namespace: z.string().min(1),
  kind: MemoryGraphNodeKind,
  title: z.string().min(1),
  content: z.string(),
  triggerPhrase: z.string().nullable(),
  strength: z.number().min(0).max(1),
  recallCount: z.number().int().nonnegative(),
  pinned: z.boolean(),
  status: MemoryGraphNodeStatus,
  validFrom: z.string(),
  invalidAt: z.string().nullable(),
  lastRecalledAt: z.string(),
  sourceEpisodeId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type MemoryGraphNode = z.infer<typeof MemoryGraphNode>;

export const MemoryNodeHistory = z.strictObject({
  nodeId: z.uuid(),
  versions: z
    .array(z.strictObject({ node: MemoryGraphNode, editedUntil: z.iso.datetime().nullable() }))
    .min(1)
    .max(50),
  truncated: z.boolean(),
});
export type MemoryNodeHistory = z.infer<typeof MemoryNodeHistory>;

export const MemoryHyperedgeInput = ScopeInput.extend({
  relation: z.string().trim().min(1).max(120),
  summary: z.string().trim().min(1).max(600),
  memberNodeIds: z.array(z.string().min(1)).min(2).max(12),
  weight: z.number().min(0.1).max(1).default(0.8),
});
export type MemoryHyperedgeInput = z.infer<typeof MemoryHyperedgeInput>;

export const MemoryHyperedge = z.object({
  id: z.string().min(1),
  scope: MemoryOsScope,
  namespace: z.string().min(1),
  relation: z.string().min(1),
  summary: z.string(),
  memberNodeIds: z.array(z.string()),
  weight: z.number(),
  createdAt: z.string(),
});
export type MemoryHyperedge = z.infer<typeof MemoryHyperedge>;

export const MemoryPaperPlaneInput = ScopeInput.extend({
  sourceAgent: z.string().trim().min(1).max(80).default("agentdesk"),
  conversationId: z.string().trim().max(128).optional(),
  goal: z.string().trim().min(1).max(600),
  activeDecisions: z.array(z.string().trim().min(1).max(300)).max(12).default([]),
  openLoops: z.array(z.string().trim().min(1).max(300)).max(12).default([]),
  userContext: z.string().trim().max(600).default(""),
  nextSteps: z.array(z.string().trim().min(1).max(300)).max(10).default([]),
});
export type MemoryPaperPlaneInput = z.infer<typeof MemoryPaperPlaneInput>;

export const MemoryPaperPlane = z.object({
  id: z.string().min(1),
  scope: MemoryOsScope,
  namespace: z.string().min(1),
  sourceAgent: z.string().min(1),
  conversationId: z.string().nullable(),
  goal: z.string(),
  activeDecisions: z.array(z.string()),
  openLoops: z.array(z.string()),
  userContext: z.string(),
  nextSteps: z.array(z.string()),
  createdAt: z.string(),
});
export type MemoryPaperPlane = z.infer<typeof MemoryPaperPlane>;

export const MemoryCitation = z.object({
  id: z.string().min(1),
  scope: MemoryOsScope,
  namespace: z.string().min(1),
  query: z.string(),
  nodeIds: z.array(z.string()),
  briefExcerpt: z.string(),
  createdAt: z.string(),
});
export type MemoryCitation = z.infer<typeof MemoryCitation>;

export const MemoryAlarm = z.object({
  id: z.string().min(1),
  scope: MemoryOsScope,
  namespace: z.string().min(1),
  kind: z.enum(["dream", "forecast", "review", "custom"]),
  scheduledAt: z.string(),
  reason: z.string(),
  status: z.enum(["pending", "fired", "skipped"]),
  lastFiredAt: z.string().nullable(),
});
export type MemoryAlarm = z.infer<typeof MemoryAlarm>;

export const MemoryAdr = z.object({
  id: z.string().min(1),
  scope: MemoryOsScope,
  namespace: z.string().min(1),
  title: z.string(),
  hypothesis: z.string(),
  changeSummary: z.string(),
  observation: z.string(),
  status: z.enum(["active", "reverted"]),
  createdAt: z.string(),
  revertedAt: z.string().nullable(),
});
export type MemoryAdr = z.infer<typeof MemoryAdr>;

export const MemoryRecallInput = ScopeInput.extend({
  query: z.string().trim().min(1).max(2000),
  limit: z.number().int().min(1).max(20).default(8),
  useLibrarianModel: z.boolean().default(false),
});
export type MemoryRecallInput = z.infer<typeof MemoryRecallInput>;

export const MemoryRetrieval = z.object({
  mode: z.enum(["local", "semantic", "partial", "fallback"]),
  indexed: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  model: z.string().min(1).max(128).optional(),
});
export type MemoryRetrieval = z.infer<typeof MemoryRetrieval>;

export const MemoryBriefResult = z.object({
  brief: z.string(),
  retrieval: MemoryRetrieval.optional(),
  usedModel: z.boolean(),
  promptCachePrefixHash: z.string(),
  matchedTriggers: z.array(MemoryGraphNode),
  tacitHabits: z.array(MemoryGraphNode),
  recalledNodes: z.array(MemoryGraphNode),
  hyperedges: z.array(MemoryHyperedge),
  latestHandoff: MemoryPaperPlane.nullable(),
  episodeIds: z.array(z.string()).default([]),
  summaryIds: z.array(z.string()).default([]),
  citationId: z.string().nullable(),
  latencyMs: z.number().int().nonnegative(),
});
export type MemoryBriefResult = z.infer<typeof MemoryBriefResult>;

export const MemoryDreamInput = ScopeInput.extend({
  force: z.boolean().default(false),
  nowIso: z.string().datetime({ offset: true }).optional(),
});
export type MemoryDreamInput = z.infer<typeof MemoryDreamInput>;

export const MemoryDreamReport = z.object({
  zeroTokenSkipped: z.boolean(),
  episodesProcessed: z.number().int().nonnegative(),
  pyramidNodesUpdated: z.number().int().nonnegative(),
  milestonesExtracted: z.number().int().nonnegative(),
  decayedCount: z.number().int().nonnegative(),
  archivedCount: z.number().int().nonnegative(),
  forecastsGenerated: z.number().int().nonnegative(),
  nextAlarmAt: z.string().nullable(),
  adrId: z.string().nullable(),
});
export type MemoryDreamReport = z.infer<typeof MemoryDreamReport>;

export const MemoryReviewItem = z.strictObject({
  nodeId: z.string().min(1),
  reason: z.enum(["expired", "expiring", "stale"]),
  dueAt: z.iso.datetime(),
});
export type MemoryReviewItem = z.infer<typeof MemoryReviewItem>;

export const MemoryReviewDecision = MemoryReviewItem.extend({
  action: z.enum(["acknowledge", "snooze"]),
});
export type MemoryReviewDecision = z.infer<typeof MemoryReviewDecision>;
export const MemoryReviewReceipt = z.strictObject({ ok: z.literal(true) });

export const MemoryGraphQuery = z.strictObject({
  asOf: z.iso.datetime({ offset: true }),
  knownAt: z.union([z.literal("latest"), z.iso.datetime({ offset: true })]).optional(),
});
export const MemoryRelationCandidate = z.strictObject({
  nodeId: z.string().min(1),
  subject: z.string().min(1).max(120),
  predicate: z.string().min(1).max(80),
  object: z.string().min(1).max(120),
});
export type MemoryRelationCandidate = z.infer<typeof MemoryRelationCandidate>;
export const MemoryGraphSlice = z.strictObject({
  asOf: z.iso.datetime(),
  knownAt: z.iso.datetime().optional(),
  relations: z.array(MemoryRelationCandidate).optional(),
  conflicts: z.array(z.strictObject({ nodeIds: z.array(z.string().min(1)).min(2) })).optional(),
  nodes: z.array(MemoryGraphNode),
  hyperedges: z.array(MemoryHyperedge),
});
export type MemoryGraphSlice = z.infer<typeof MemoryGraphSlice>;

export const MemoryAnalysisInput = z.strictObject({
  scope: z.literal("personal").default("personal"),
  namespace: z.literal("default").default("default"),
  nodeIds: z
    .array(z.string().min(1).max(128))
    .min(2)
    .max(8)
    .refine((ids) => new Set(ids).size === ids.length),
  useModel: z.boolean().default(false),
});
export type MemoryAnalysisInput = z.infer<typeof MemoryAnalysisInput>;

export const MemoryAnalysisResult = z.strictObject({
  summary: z.string().trim().min(1).max(1600),
  conflicts: z
    .array(
      z.strictObject({
        leftId: z.string().min(1).max(128),
        rightId: z.string().min(1).max(128),
        reason: z.string().trim().min(1).max(400),
      }),
    )
    .max(28),
  usedModel: z.boolean(),
});
export type MemoryAnalysisResult = z.infer<typeof MemoryAnalysisResult>;

export const MemoryNebulaSnapshot = z.object({
  reviewItems: z.array(MemoryReviewItem).optional(),
  scope: MemoryOsScope,
  namespace: z.string(),
  episodes: z.array(MemoryEpisode),
  pyramid: z.array(MemoryPyramidNode),
  nodes: z.array(MemoryGraphNode),
  hyperedges: z.array(MemoryHyperedge),
  handoffs: z.array(MemoryPaperPlane),
  citations: z.array(MemoryCitation),
  alarms: z.array(MemoryAlarm),
  adrs: z.array(MemoryAdr),
  stats: z.object({
    episodeCount: z.number().int().nonnegative(),
    activeNodes: z.number().int().nonnegative(),
    tacitHabits: z.number().int().nonnegative(),
    hyperedgeCount: z.number().int().nonnegative(),
    archivedNodes: z.number().int().nonnegative(),
  }),
});
export type MemoryNebulaSnapshot = z.infer<typeof MemoryNebulaSnapshot>;
