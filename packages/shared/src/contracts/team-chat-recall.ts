import { z } from "zod";
import { TeamChatDelivery } from "./team-agent";

export const TeamChatRecallQuery = z.strictObject({});
// A reply reference never includes its question, answer, or the knowledge excerpt.
export const TeamChatRecallReference = z.strictObject({
  messageId: z.uuid(),
  entryId: z.uuid(),
  version: z.int().positive(),
  currentVersion: z.int().positive(),
  validity: z.enum(["current", "superseded", "withdrawn", "inactive"]),
  providedAt: z.iso.datetime().optional(),
});
export type TeamChatRecallReference = z.infer<typeof TeamChatRecallReference>;

// Owner-only delivery detail uses the original question as its stable key.
export const TeamChatRecallUse = TeamChatRecallReference.extend({
  seq: z.int().positive(),
  connectionId: z.uuid(),
  agent: TeamChatDelivery.shape.name,
  status: TeamChatDelivery.shape.status,
  updatedAt: TeamChatDelivery.shape.updatedAt,
  replyId: z.uuid().optional(),
});
export type TeamChatRecallUse = z.infer<typeof TeamChatRecallUse>;

export const TeamChatRecallReport = z.strictObject({
  roomId: z.uuid(),
  uses: TeamChatRecallUse.array(),
  references: TeamChatRecallReference.array(),
});
export type TeamChatRecallReport = z.infer<typeof TeamChatRecallReport>;
