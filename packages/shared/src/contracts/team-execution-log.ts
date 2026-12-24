import { z } from "zod";

const Text = z.string().trim().min(1);

export const TeamExecutionEntryInput = z.strictObject({
  id: z.string().uuid(),
  kind: z.enum(["stage", "message", "command", "output", "files", "check", "notice"]),
  text: Text.max(4000),
});
export const TeamExecutionEntry = TeamExecutionEntryInput.extend({
  connectionId: z.uuid().optional(),
  seq: z.number().int().positive(),
  attempt: z.number().int().positive(),
  createdAt: z.string(),
});
export type TeamExecutionEntry = z.infer<typeof TeamExecutionEntry>;
export type TeamExecutionInput = z.infer<typeof TeamExecutionEntryInput>;
export const TeamExecutionBatch = z.strictObject({
  lease: Text.max(256),
  entries: z.array(TeamExecutionEntryInput).min(1).max(16),
});
export const TeamExecutionPage = z.object({
  entries: z.array(TeamExecutionEntry),
  cursor: z.number().int().nonnegative(),
  truncated: z.boolean(),
});
export type TeamExecutionPage = z.infer<typeof TeamExecutionPage>;
