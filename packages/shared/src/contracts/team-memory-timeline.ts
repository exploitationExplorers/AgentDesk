import { z } from "zod";
import { TeamMemoryGraphQuery } from "./team-memory-graph";
import { TeamDeliverySnapshot } from "./team-delivery-history";

const timestamp = z.iso.datetime({ precision: 3 });
export const TeamMemoryEvent = z.strictObject({
  kind: z.enum(["request", "submit", "review", "revise", "approve", "cancel", "experience"]),
  at: timestamp,
  attempt: z.int().positive().optional(),
  revision: TeamDeliverySnapshot.shape.revision.optional(),
  messageId: z.uuid().optional(),
  checks: TeamDeliverySnapshot.shape.checks.optional(),
  cited: z.literal(true).optional(),
  adopted: z.literal(true).optional(),
  entryId: z.uuid().optional(),
});
export type TeamMemoryEvent = z.infer<typeof TeamMemoryEvent>;

// No message text, task instructions, check commands or credentials in the timeline.
export const TeamMemoryTimeline = TeamMemoryGraphQuery.extend({
  roomId: z.uuid(),
  taskId: z.uuid(),
  events: z.array(TeamMemoryEvent).max(442),
  truncated: z.boolean(),
});
export type TeamMemoryTimeline = z.infer<typeof TeamMemoryTimeline>;
