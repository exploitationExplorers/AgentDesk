import { lstat, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import type { DiskCategory, DiskMode, DiskTier } from "@agentdesk/shared";
import type { DiskScanItem } from "./disk-cleanup-plan";
import { diskIdentity, existsDiskEntry, measureDiskItem } from "./disk-measurement";
import {
  applyTierGuard,
  cacheRules,
  genericCacheRoots,
  isProtectedPath,
  isSafeDeletionTarget,
  userContentRoots,
  type DiskEnv,
  type DiskLimits,
  type DiskRule,
} from "./disk-rules";

export interface ScannedDiskItem extends DiskScanItem {
  realPath: string;
  ruleTier: DiskTier;
  locked: boolean;
  identity?: string;
  contentsIdentity?: string;
}

export interface CandidateSpec {
  title: string;
  category: DiskCategory;
  tier: DiskTier;
  mode: DiskMode;
  regenerable: boolean;
  reason: string;
  locked?: boolean;
  minBytes: number;
}

type Consider = (target: string, spec: CandidateSpec) => Promise<void>;

export async function collectDiskCandidatePaths(
  env: DiskEnv,
  limits: DiskLimits,
  prefixes: string[],
  consider: Consider,
): Promise<void> {
  for (const rule of cacheRules(env.platform)) {
    for (const target of rule.paths(env)) {
      await consider(target, specFromRule(rule, limits));
    }
  }
  const firefoxProfiles = join(env.local, "Mozilla", "Firefox", "Profiles");
  for (const target of await findProfileCaches(env.platform, firefoxProfiles, ["cache2"])) {
    await consider(target, {
      title: "Firefox 网页缓存",
      category: "browser",
      tier: "primary",
      mode: "contents",
      regenerable: true,
      reason: "网页缓存，删除后自动重建；书签和登录状态不在这个目录",
      minBytes: limits.knownMinBytes,
    });
  }
  const jetbrainsProfiles = join(env.local, "JetBrains");
  for (const target of await findProfileCaches(env.platform, jetbrainsProfiles, [
    "caches",
    "tmp",
  ])) {
    await consider(target, {
      title: "JetBrains 缓存",
      category: "app",
      tier: "primary",
      mode: "contents",
      regenerable: true,
      reason: "索引缓存，下次打开项目会重新建立索引",
      minBytes: limits.knownMinBytes,
    });
  }
  await collectGenericCaches(env, limits, consider, prefixes);
  await collectUserFiles(env, limits, consider);
}

async function readCandidateIdentity(
  target: string,
  env: DiskEnv,
  prefixes: string[],
  volumePath: string,
): Promise<{ realPath: string; identity: string } | null> {
  try {
    const st = await lstat(target);
    if (st.isSymbolicLink()) return null;
    if (!st.isDirectory() && !st.isFile()) return null;
    const realPath = await realpath(target);
    if (isProtectedPath(realPath, env, prefixes)) return null;
    if (!isSafeDeletionTarget(realPath, env, prefixes, st.isFile() ? [volumePath] : []))
      return null;
    return { realPath, identity: diskIdentity(st) };
  } catch {
    return null;
  }
}

export async function measureDiskCandidate({
  env,
  limits,
  target,
  spec,
  prefixes,
  budget,
  nextId,
  volumePath,
}: {
  env: DiskEnv;
  limits: DiskLimits;
  target: string;
  spec: CandidateSpec;
  prefixes: string[];
  budget: { left: number };
  nextId: () => string;
  volumePath: string;
}): Promise<ScannedDiskItem | null> {
  const info = await readCandidateIdentity(target, env, prefixes, volumePath);
  if (!info) return null;
  const allowance = Math.min(budget.left, limits.maxEntriesPerItem);
  const perItem = { left: allowance };
  const measured = await measureDiskItem(
    info.realPath,
    perItem,
    (path) => !isProtectedPath(path, env, prefixes),
  );
  budget.left -= allowance - perItem.left;
  if (!measured || (measured.bytes < spec.minBytes && !measured.truncated)) return null;
  const { hasGit } = measured;
  const ruleTier: DiskTier = hasGit || measured.truncated ? "keep" : spec.tier;
  const subject = {
    tier: ruleTier,
    ruleTier,
    category: spec.category,
    regenerable: hasGit ? false : spec.regenerable,
    protected: false,
    locked: hasGit || (spec.locked ?? false),
    hasGit,
  };
  return {
    id: nextId(),
    title: spec.title,
    path: target,
    realPath: info.realPath,
    bytes: measured.bytes,
    tier: applyTierGuard(subject),
    ruleTier,
    category: spec.category,
    reason: hasGit
      ? "包含 Git 仓库，只展示不清理"
      : measured.truncated
        ? "目录未完整检查，仅展示已统计占用"
        : spec.reason,
    mode: spec.mode,
    regenerable: subject.regenerable,
    protected: false,
    locked: subject.locked,
    hasGit,
    daysSinceUsed: daysSince(measured.newestMs),
    truncated: measured.truncated,
    identity: info.identity,
    contentsIdentity: measured.identity,
  };
}

function specFromRule(rule: DiskRule, limits: DiskLimits): CandidateSpec {
  return {
    title: rule.title,
    category: rule.category,
    tier: rule.tier,
    mode: rule.mode,
    regenerable: rule.regenerable,
    reason: rule.reason,
    locked: rule.locked ?? rule.tier !== "primary",
    minBytes: rule.minBytes ?? limits.knownMinBytes,
  };
}

async function collectGenericCaches(
  env: DiskEnv,
  limits: DiskLimits,
  consider: Consider,
  prefixes: string[],
): Promise<void> {
  for (const root of genericCacheRoots(env)) {
    let entries;
    try {
      entries = await readdir(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const target = join(root, entry.name);
      if (isProtectedPath(target, env, prefixes)) continue;
      await consider(target, {
        title: entry.name,
        category: "app",
        tier: "optional",
        mode: "contents",
        regenerable: false,
        locked: true,
        reason: "应用缓存。删除后第一次打开会稍慢，一般不影响账号和文件",
        minBytes: limits.genericMinBytes,
      });
    }
  }
}

async function collectUserFiles(
  env: DiskEnv,
  limits: DiskLimits,
  consider: Consider,
): Promise<void> {
  for (const root of userContentRoots(env)) {
    let entries;
    try {
      entries = await readdir(root.path, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.name === "$RECYCLE.BIN" || entry.name === "System Volume Information") continue;
      const target = join(root.path, entry.name);
      const kind = await readUserContentKind(target);
      if (!kind) continue;
      const file = kind === "file";
      await consider(target, {
        title: entry.name,
        category: "user",
        tier: "optional",
        mode: "whole",
        regenerable: false,
        locked: true,
        minBytes: file ? limits.largeFileMinBytes : limits.largeDirMinBytes,
        reason: `${root.label}里的${file ? "大文件" : "大文件夹"}。确认不再需要后再清理`,
      });
    }
  }
}

async function readUserContentKind(target: string): Promise<"file" | "directory" | null> {
  let stat;
  try {
    stat = await lstat(target);
  } catch {
    return null;
  }
  if (stat.isSymbolicLink()) return null;
  if (stat.isFile()) return "file";
  if (!stat.isDirectory() || (await existsDiskEntry(join(target, ".git")))) return null;
  return "directory";
}

function daysSince(mtimeMs: number): number {
  if (!Number.isFinite(mtimeMs) || mtimeMs <= 0) return 0;
  return Math.max(0, Math.floor((Date.now() - mtimeMs) / 86_400_000));
}

async function findProfileCaches(
  platform: NodeJS.Platform,
  root: string,
  directoryNames: readonly string[],
): Promise<string[]> {
  if (platform !== "win32") return [];
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const found: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    for (const name of directoryNames) {
      const target = join(root, entry.name, name);
      try {
        const st = await lstat(target);
        if (st.isDirectory() && !st.isSymbolicLink()) found.push(target);
      } catch {
        // Some profiles do not have this cache directory.
      }
    }
  }
  return found;
}
