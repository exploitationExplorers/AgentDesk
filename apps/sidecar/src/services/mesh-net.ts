import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { MeshDeviceOs, MeshExecutorKind } from "@agentdesk/shared";

export function detectOs(): MeshDeviceOs {
  return process.platform === "darwin"
    ? "macos"
    : process.platform === "win32"
      ? "windows"
      : "linux";
}

export function detectLanIp(): string {
  for (const entries of Object.values(os.networkInterfaces())) {
    const match = entries?.find((e) => e.family === "IPv4" && !e.internal);
    if (match) return match.address;
  }
  return "127.0.0.1";
}

function hasBinaryInPath(binNames: readonly string[]): boolean {
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const exts = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];
  return dirs.some((dir) =>
    binNames.some((bin) => exts.some((ext) => fs.existsSync(path.join(dir, `${bin}${ext}`)))),
  );
}

export function detectLocalExecutors(): MeshExecutorKind[] {
  const found: MeshExecutorKind[] = [];
  if (hasBinaryInPath(["claude"])) found.push("claude-code");
  if (hasBinaryInPath(["codex"])) found.push("codex");
  if (hasBinaryInPath(["cursor", "agent"])) found.push("cursor");
  if (hasBinaryInPath(["gemini"])) found.push("gemini");
  return found.length > 0 ? found : ["orchestrator"];
}

export function generateSixDigitCode(): string {
  return String(crypto.randomInt(100000, 999999));
}

export function timingSafeEquals(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}
