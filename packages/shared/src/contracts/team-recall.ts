import { z } from "zod";

export const TeamRecallConnection = z.strictObject({
  connectionId: z.uuid(),
  enabled: z.boolean(),
  available: z.boolean(),
  revision: z.int().nonnegative(),
  sources: z.array(z.strictObject({ entryId: z.uuid(), version: z.int().positive() })),
});
export type TeamRecallConnection = z.infer<typeof TeamRecallConnection>;
export const TeamRecallSettings = z.strictObject({
  roomId: z.uuid(),
  connections: z.array(TeamRecallConnection),
});
export type TeamRecallSettings = z.infer<typeof TeamRecallSettings>;
export const TeamRecallChange = TeamRecallConnection.pick({
  connectionId: true,
  enabled: true,
  revision: true,
}).extend({ roomId: z.uuid() });
export type TeamRecallChange = z.infer<typeof TeamRecallChange>;
