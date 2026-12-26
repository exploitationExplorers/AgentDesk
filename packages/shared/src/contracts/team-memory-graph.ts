import { z } from "zod";
import { TeamMemoryRecallInput } from "./team-command";

const snapshotTime = z.iso.datetime({ precision: 3 }).optional();
export const TeamMemoryGraphQuery = TeamMemoryRecallInput.pick({ environment: true }).extend({
  asOf: snapshotTime,
});
export type TeamMemoryGraphQuery = z.infer<typeof TeamMemoryGraphQuery>;

export const TeamMemoryGraphRequest = TeamMemoryGraphQuery.extend({
  focusEntryId: z.uuid().optional(),
});
export type TeamMemoryGraphRequest = z.infer<typeof TeamMemoryGraphRequest>;

export const TeamMemoryGraphNode = z.strictObject({
  id: z.string().min(1),
  kind: z.enum(["document", "relation", "experience", "delivery"]),
  title: z.string().min(1),
  excerpt: z.string().max(600),
  source: z.string().min(1),
  version: z.string().min(1),
  recordedAt: z.iso.datetime({ offset: true }),
  line: z.number().int().positive().optional(),
});
export type TeamMemoryGraphNode = z.infer<typeof TeamMemoryGraphNode>;

export const TeamMemoryGraphEdge = z.strictObject({
  from: z.string().min(1),
  to: z.string().min(1),
  kind: z.enum(["describes", "derived_from", "depends_on", "resolved_with"]),
});
export type TeamMemoryGraphEdge = z.infer<typeof TeamMemoryGraphEdge>;

export const TeamMemoryGraph = z.strictObject({
  roomId: z.string().min(1),
  environment: TeamMemoryRecallInput.shape.environment.unwrap(),
  asOf: snapshotTime,
  truncated: z.boolean(),
  nodes: z.array(TeamMemoryGraphNode).max(100),
  edges: z.array(TeamMemoryGraphEdge).max(300),
});
export type TeamMemoryGraph = z.infer<typeof TeamMemoryGraph>;
