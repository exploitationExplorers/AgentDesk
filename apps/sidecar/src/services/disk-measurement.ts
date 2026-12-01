import { createHash } from "node:crypto";
import type { Stats } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";

interface Measured {
  bytes: number;
  newestMs: number;
  truncated: boolean;
  hasGit: boolean;
  identity: string;
}

export function diskIdentity(stat: Stats): string {
  return JSON.stringify([stat.dev, stat.ino, stat.mode, stat.size, stat.mtimeMs, stat.ctimeMs]);
}

export async function existsDiskEntry(target: string): Promise<boolean> {
  try {
    const st = await lstat(target);
    return st.isDirectory() || st.isFile();
  } catch {
    return false;
  }
}

export async function measureDiskItem(
  target: string,
  budget: { left: number },
  canRead: (path: string) => boolean = () => true,
): Promise<Measured | null> {
  let rootStat;
  try {
    rootStat = await lstat(target);
  } catch {
    return null;
  }
  if (rootStat.isSymbolicLink()) return null;
  if (rootStat.isFile()) {
    budget.left -= 1;
    return {
      bytes: rootStat.size,
      newestMs: rootStat.mtimeMs,
      truncated: false,
      hasGit: false,
      identity: diskIdentity(rootStat),
    };
  }
  if (!rootStat.isDirectory()) return null;
  let bytes = 0;
  let newestMs = rootStat.mtimeMs;
  let truncated = false;
  let hasGit = await existsDiskEntry(join(target, ".git"));
  const identity = createHash("sha256").update(diskIdentity(rootStat));
  const stack = [target];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      truncated = true;
      continue;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (budget.left <= 0) {
        truncated = true;
        break;
      }
      budget.left -= 1;
      if (entry.isSymbolicLink()) {
        truncated = true;
        continue;
      }
      const child = join(dir, entry.name);
      if (entry.name.toLowerCase() === ".git") hasGit = true;
      if (
        !canRead(child) ||
        [".ssh", ".gnupg", ".aws", ".codex", ".claude"].includes(entry.name.toLowerCase())
      ) {
        truncated = true;
        continue;
      }
      try {
        const st = await lstat(child);
        if (st.isSymbolicLink() || st.dev !== rootStat.dev || (!st.isDirectory() && !st.isFile())) {
          truncated = true;
          continue;
        }
        identity.update(JSON.stringify([child, diskIdentity(st)]));
        if (st.isDirectory()) stack.push(child);
        else bytes += st.size;
        if (st.mtimeMs > newestMs) newestMs = st.mtimeMs;
      } catch {
        // 被占用或没有权限的文件不计入
        truncated = true;
      }
    }
    if (truncated) break;
  }
  return { bytes, newestMs, truncated, hasGit, identity: identity.digest("hex") };
}
