import { z } from "zod";

const version = z.int().positive();
const scope = z.strictObject({ roomId: z.uuid(), entryId: z.uuid() });
const action = z.enum(["propose", "review", "approve", "reject", "withdraw"]);
const reason = z.string().trim().min(1).max(500);
const base = scope.extend({
  requestId: z.uuid(),
  expectedVersion: version,
  expectedSequence: z.int().nonnegative(),
  reason,
});
export const TeamExperienceChange = z.discriminatedUnion("action", [
  base.extend({ action: z.literal("propose"), content: z.string().trim().min(1).max(4000) }),
  base.extend({ action: action.exclude(["propose"]) }),
]);
export type TeamExperienceChange = z.infer<typeof TeamExperienceChange>;
export const TeamExperienceUse = z.strictObject({
  connectionId: z.uuid(),
  taskId: z.uuid(),
  attempt: version,
  version,
  at: z.iso.datetime(),
});
export type TeamExperienceUse = z.infer<typeof TeamExperienceUse>;
export const TeamExperienceEvent = z.strictObject({
  action,
  reason,
  at: z.iso.datetime(),
  memberId: z.uuid(),
  version,
  stopped: z.array(TeamExperienceUse),
});
export type TeamExperienceEvent = z.infer<typeof TeamExperienceEvent>;
export const TeamExperienceImpact = scope.extend({
  version,
  sequence: z.int().nonnegative(),
  status: z.enum(["active", "withdrawn", "inactive"]),
  content: z.string(),
  title: z.string(),
  pending: z
    .strictObject({ content: z.string(), authorId: z.uuid(), reviewerId: z.uuid().optional() })
    .optional(),
  events: z.array(TeamExperienceEvent),
  uses: z.array(TeamExperienceUse.extend({ active: z.boolean() })),
});
export type TeamExperienceImpact = z.infer<typeof TeamExperienceImpact>;
export const TeamExperienceChanges = z.strictObject({
  roomId: z.uuid(),
  items: z.array(TeamExperienceImpact),
});
export type TeamExperienceChanges = z.infer<typeof TeamExperienceChanges>;
