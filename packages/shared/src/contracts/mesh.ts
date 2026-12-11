import { z } from "zod";

export const MeshDeviceOs = z.enum(["macos", "windows", "linux"]);
export type MeshDeviceOs = z.infer<typeof MeshDeviceOs>;

export const MeshExecutorKind = z.enum([
  "claude-code",
  "codex",
  "cursor",
  "gemini",
  "orchestrator",
]);
export type MeshExecutorKind = z.infer<typeof MeshExecutorKind>;

export const MeshPeerStatus = z.enum(["discovered", "connected"]);
export type MeshPeerStatus = z.infer<typeof MeshPeerStatus>;

export const MeshPeer = z.object({
  id: z.string(),
  name: z.string(),
  os: MeshDeviceOs,
  lanIp: z.string(),
  port: z.number().int().positive(),
  latencyMs: z.number().int().nonnegative(),
  executors: z.array(MeshExecutorKind),
  status: MeshPeerStatus,
  connectedAt: z.string().optional(),
  lastSeenAt: z.string(),
});
export type MeshPeer = z.infer<typeof MeshPeer>;

export const MeshSessionInfo = z.object({
  code: z.string(),
  pairingCode: z.string().optional(),
  hostName: z.string(),
  os: MeshDeviceOs,
  lanIp: z.string(),
  port: z.number().int().positive(),
  publicUrl: z.string().optional(),
  inviteUrl: z.string().optional(),
  installUrl: z.string().optional(),
  mcpUrl: z.string().optional(),
  joinCommand: z.string(),
  joinUrl: z.string(),
  localExecutors: z.array(MeshExecutorKind),
  peers: z.array(MeshPeer),
});
export type MeshSessionInfo = z.infer<typeof MeshSessionInfo>;

export const MeshPublicUrlInput = z.object({
  publicUrl: z.string().trim().max(256),
});
export type MeshPublicUrlInput = z.infer<typeof MeshPublicUrlInput>;

export const MeshJoinInput = z.object({
  code: z.string().trim().min(4).max(16),
  deviceName: z.string().trim().min(1).max(80),
  os: MeshDeviceOs.default("windows"),
  lanIp: z.string().trim().max(64).default("127.0.0.1"),
  port: z.number().int().positive().default(17890),
  executors: z.array(MeshExecutorKind).min(1),
});
export type MeshJoinInput = z.infer<typeof MeshJoinInput>;

export const MeshJoinResult = z.object({
  peer: MeshPeer,
  token: z.string(),
  hostName: z.string(),
});
export type MeshJoinResult = z.infer<typeof MeshJoinResult>;
