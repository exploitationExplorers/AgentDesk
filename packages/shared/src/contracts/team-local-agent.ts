import { z } from "zod";

export const TeamLocalChatPreset = z.enum(["codex-local", "codex", "antigravity"]);
export type TeamLocalChatPreset = z.infer<typeof TeamLocalChatPreset>;

export const TeamLocalAgentProvider = z.object({
  preset: TeamLocalChatPreset,
  label: z.string().min(1).max(80),
  command: z.string().max(400).optional(),
  available: z.boolean(),
});
export type TeamLocalAgentProvider = z.infer<typeof TeamLocalAgentProvider>;

export const TeamLocalManagedAgentStatus = z.enum(["starting", "listening", "stopped", "error"]);
export type TeamLocalManagedAgentStatus = z.infer<typeof TeamLocalManagedAgentStatus>;

export const TeamLocalManagedAgent = z.object({
  connectionId: z.uuid(),
  roomId: z.string().min(1).max(128),
  memberId: z.string().min(1).max(128),
  preset: TeamLocalChatPreset,
  name: z.string().trim().min(1).max(80),
  status: TeamLocalManagedAgentStatus,
  startedAt: z.iso.datetime(),
  lastError: z.string().max(240).optional(),
});
export type TeamLocalManagedAgent = z.infer<typeof TeamLocalManagedAgent>;

export const TeamLocalConnectInput = z.strictObject({
  serverUrl: z.string().url().max(500),
  sessionToken: z.string().min(16).max(512),
  preset: TeamLocalChatPreset,
  name: z.string().trim().min(1).max(80),
});
export type TeamLocalConnectInput = z.infer<typeof TeamLocalConnectInput>;
