import { z } from "zod";

export const TeamChatKnowledgeHeader = "X-AgentDesk-Chat-Knowledge";
export const TeamChatKnowledgeMode = z.enum(["index", "summary"]);
export type TeamChatKnowledgeMode = z.infer<typeof TeamChatKnowledgeMode>;
export const TeamChatKnowledgeLimit = 3;
export const TeamChatExcerptLimit = 480;
const item = z.strictObject({
  title: z.string().min(1).max(200),
  version: z.int().positive(),
});

// Only a connection-scoped inbox may carry excerpts. Room records expose the mode alone.
export const TeamInboxKnowledge = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("index"),
    items: item.array().min(1).max(TeamChatKnowledgeLimit),
  }),
  z.strictObject({
    mode: z.literal("summary"),
    items: item
      .extend({
        excerpt: z.string().min(1).max(TeamChatExcerptLimit),
        truncated: z.boolean(),
      })
      .array()
      .min(1)
      .max(TeamChatKnowledgeLimit),
  }),
]);
export type TeamInboxKnowledge = z.infer<typeof TeamInboxKnowledge>;
