import { z } from "zod";

export const TeamLocalChatPreset = z.enum([
  "codex-local",
  "codex",
  "antigravity",
  "claude-code",
  "gemini-cli",
]);
export type TeamLocalChatPreset = z.infer<typeof TeamLocalChatPreset>;

// Only local configuration can grant more execution time. Room messages cannot.
export const TeamChatTimeoutMs = z.int().min(1_000).max(300_000);
export const TeamChatTimeouts = z.strictObject({
  replyMs: TeamChatTimeoutMs,
  reviewMs: TeamChatTimeoutMs,
});
export type TeamChatTimeouts = z.infer<typeof TeamChatTimeouts>;
export const TeamChatDefaultTimeoutMs = 90_000;

export const TeamLocalAgentProvider = z.object({
  preset: TeamLocalChatPreset,
  label: z.string().min(1).max(80),
  command: z.string().max(400).optional(),
  available: z.boolean(),
  mcpConfigurable: z.boolean().optional(),
  setupError: z.enum(["auth_required", "isolation_failed"]).optional(),
});
export type TeamLocalAgentProvider = z.infer<typeof TeamLocalAgentProvider>;

export const TeamLocalManagedAgentStatus = z.enum(["starting", "listening", "stopped", "error"]);
export type TeamLocalManagedAgentStatus = z.infer<typeof TeamLocalManagedAgentStatus>;

export const TeamLocalAgentErrorCode = z.enum([
  "cli_missing",
  "auth_required",
  "quota_exceeded",
  "network_error",
  "probe_timeout",
  "probe_failed",
  "isolation_failed",
  "revoked",
  "listener_exited",
  "start_cancelled",
  "stop_failed",
  "revoke_failed",
  "cleanup_failed",
  "pair_failed",
  "busy",
  "preset_required",
]);
export type TeamLocalAgentErrorCode = z.infer<typeof TeamLocalAgentErrorCode>;

export const TeamLocalAgentFailure = z.strictObject({
  errorCode: TeamLocalAgentErrorCode,
  connectionId: z.uuid().optional(),
  rollback: z.enum(["revoked", "disconnect_required", "cleanup_required"]).optional(),
});
export type TeamLocalAgentFailure = z.infer<typeof TeamLocalAgentFailure>;

// Only this protocol crosses the managed listener IPC channel.
export const TeamLocalListenerEvent = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("ready"), connectionId: z.uuid() }),
  z.strictObject({ type: z.literal("error"), errorCode: TeamLocalAgentErrorCode }),
]);
export type TeamLocalListenerEvent = z.infer<typeof TeamLocalListenerEvent>;

export const TeamLocalListenerStart = z.strictObject({
  type: z.literal("start"),
  connectionId: z.uuid(),
  timeouts: TeamChatTimeouts.optional(),
});
export type TeamLocalListenerStart = z.infer<typeof TeamLocalListenerStart>;

export const TeamLocalManagedAgent = z.object({
  connectionId: z.uuid(),
  roomId: z.string().min(1).max(128),
  memberId: z.string().min(1).max(128),
  // Pre-metadata homes require an explicit preset on the first restart.
  preset: TeamLocalChatPreset.optional(),
  timeouts: TeamChatTimeouts.optional(),
  name: z.string().trim().min(1).max(80),
  status: TeamLocalManagedAgentStatus,
  startedAt: z.iso.datetime(),
  errorCode: TeamLocalAgentErrorCode.optional(),
  disconnectRequired: z.boolean().optional(),
  lastError: z.string().max(240).optional(),
});
export type TeamLocalManagedAgent = z.infer<typeof TeamLocalManagedAgent>;

export const TeamLocalConnectInput = z.strictObject({
  serverUrl: z.string().url().max(500),
  sessionToken: z.string().min(16).max(512),
  preset: TeamLocalChatPreset,
  timeouts: TeamChatTimeouts.optional(),
  name: z.string().trim().min(1).max(80),
});
export type TeamLocalConnectInput = z.infer<typeof TeamLocalConnectInput>;

export const TeamLocalRestartInput = z.strictObject({
  preset: TeamLocalChatPreset.optional(),
  timeouts: TeamChatTimeouts.optional(),
});
export type TeamLocalRestartInput = z.infer<typeof TeamLocalRestartInput>;
export const TeamLocalDisconnectInput = TeamLocalConnectInput.pick({
  serverUrl: true,
  sessionToken: true,
});
export type TeamLocalDisconnectInput = z.infer<typeof TeamLocalDisconnectInput>;
export const TeamLocalActionResult = z.strictObject({ ok: z.literal(true) });
export type TeamLocalActionResult = z.infer<typeof TeamLocalActionResult>;
