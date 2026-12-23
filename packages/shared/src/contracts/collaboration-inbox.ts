import { z } from "zod";

export const InboxSeat = z.enum(["gemini", "codex"]);
export type InboxSeat = z.infer<typeof InboxSeat>;
const cursor = z.int().nonnegative();
export const InboxRequest = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.enum(["read", "pending"]),
    seat: InboxSeat,
    after: cursor.default(0),
  }),
  z.strictObject({
    action: z.literal("reply"),
    seat: InboxSeat,
    to: cursor,
    content: z.string().trim().min(1).max(8000),
  }),
]);
export type InboxRequest = z.infer<typeof InboxRequest>;
export const InboxPage = z.strictObject({
  roomId: z.string(),
  messages: z.array(
    z.strictObject({
      seq: z.int().positive(),
      sender: z.enum(["owner", "gemini", "codex"]),
      to: z.array(InboxSeat),
      content: z.string(),
      replyTo: cursor.optional(),
    }),
  ),
  more: z.boolean(),
});
export type InboxPage = z.infer<typeof InboxPage>;
