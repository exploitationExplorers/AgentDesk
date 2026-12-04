import { lstat, realpath, rm } from "node:fs/promises";
import type { DiskMode, DiskVolume } from "@agentdesk/shared";
import { canCleanDiskCandidate } from "./disk-cleanup-plan";
import { diskIdentity, measureDiskItem } from "./disk-measurement";
import { readRecycleBinBytes } from "./disk-recycle-bin";
import {
  isProtectedPath,
  isSafeDeletionTarget,
  pathKey,
  protectedPrefixes,
  type DiskEnv,
  type DiskLimits,
} from "./disk-rules";
import type { ScannedDiskItem } from "./disk-scan-candidates";
import { emptyTrash, moveToTrash, removeContents } from "./disk-system";
import { volumeForPath } from "./disk-volumes";

type CleanupAction = "trash" | "delete";
type CleanupFailure = { ok: false; reason: string };
type CleanupOutcome = { ok: true; action: CleanupAction } | CleanupFailure;

export async function executeDiskCleanupItem({
  item,
  action,
  volumePath,
  volumes,
  env,
  limits,
  extraProtected,
}: {
  item: ScannedDiskItem;
  action: CleanupAction;
  volumePath: string;
  volumes: DiskVolume[];
  env: DiskEnv;
  limits: DiskLimits;
  extraProtected: string[];
}): Promise<CleanupOutcome> {
  if (!canCleanDiskCandidate(item)) {
    return { ok: false, reason: "这一项只展示，不会清理" };
  }
  if (item.mode === "recycle") return emptyScannedRecycleBin(env, limits, volumePath, item);
  const target = await readCleanupTarget(item, env);
  if (!target.ok) return target;
  const { realPath, isFile } = target;
  const owner = volumeForPath(
    realPath,
    volumes.map((volume) => ({ path: volume.volumePath, label: volume.label })),
    env,
  );
  if (!owner || pathKey(owner.path, env.platform) !== pathKey(volumePath, env.platform))
    return { ok: false, reason: "目标所在磁盘已变化" };
  const prefixes = protectedPrefixes(env, extraProtected);
  if (
    !isSafeDeletionTarget(realPath, env, prefixes, isFile ? [volumePath] : []) ||
    isProtectedPath(realPath, env, prefixes)
  ) {
    return { ok: false, reason: "路径不在允许清理的范围内" };
  }
  if (!isFile) {
    const invalid = await checkDirectoryContents({
      realPath,
      contentsIdentity: item.contentsIdentity,
      env,
      prefixes,
      maxEntries: limits.maxEntriesPerItem,
      volumes,
      volumePath,
    });
    if (invalid) return invalid;
  }
  return cleanValidatedTarget(realPath, isFile, item.mode, action, env.platform);
}

async function cleanValidatedTarget(
  realPath: string,
  isFile: boolean,
  mode: DiskMode,
  action: CleanupAction,
  platform: NodeJS.Platform,
): Promise<CleanupOutcome> {
  try {
    if (action === "trash") {
      await moveToTrash(realPath, platform);
      return { ok: true, action: "trash" };
    }
    if (mode === "contents") await removeContents(realPath);
    else await rm(realPath, { recursive: !isFile });
    return { ok: true, action: "delete" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "删除失败";
    return { ok: false, reason: message };
  }
}

async function emptyScannedRecycleBin(
  env: DiskEnv,
  limits: DiskLimits,
  volumePath: string,
  item: ScannedDiskItem,
): Promise<CleanupOutcome> {
  const bytes = await readRecycleBinBytes(env, limits, volumePath, item);
  if (bytes !== item.bytes) return { ok: false, reason: "回收站内容已变化，请重新扫描" };
  const emptied = await emptyTrash(env, volumePath);
  return emptied.ok ? { ok: true, action: "delete" } : { ok: false, reason: emptied.reason };
}

async function readCleanupTarget(
  item: ScannedDiskItem,
  env: DiskEnv,
): Promise<{ ok: true; realPath: string; isFile: boolean } | CleanupFailure> {
  let realPath: string;
  let isFile: boolean;
  try {
    const st = await lstat(item.path);
    if (st.isSymbolicLink()) return { ok: false, reason: "路径是符号链接，已跳过" };
    if (diskIdentity(st) !== item.identity)
      return { ok: false, reason: "扫描后项目发生变化，请重新扫描" };
    isFile = st.isFile();
    realPath = await realpath(item.path);
  } catch {
    return { ok: false, reason: "路径已经不存在" };
  }
  if (pathKey(realPath, env.platform) !== pathKey(item.realPath, env.platform)) {
    return { ok: false, reason: "扫描后路径发生了变化" };
  }
  return { ok: true, realPath, isFile };
}

// A directory may have gained protected content since the scan was approved.
async function checkDirectoryContents({
  realPath,
  contentsIdentity,
  env,
  prefixes,
  maxEntries,
  volumes,
  volumePath,
}: {
  realPath: string;
  contentsIdentity?: string;
  env: DiskEnv;
  prefixes: string[];
  maxEntries: number;
  volumes: DiskVolume[];
  volumePath: string;
}): Promise<CleanupFailure | undefined> {
  const measured = await measureDiskItem(
    realPath,
    { left: maxEntries },
    (path) =>
      !isProtectedPath(path, env, prefixes) &&
      !volumes.some(
        (volume) =>
          volume.volumePath !== volumePath &&
          pathKey(path, env.platform) === pathKey(volume.volumePath, env.platform),
      ),
  );
  if (!measured || measured.hasGit || measured.truncated) {
    return { ok: false, reason: "目录包含受保护内容或未完整检查，请重新扫描" };
  }
  if (measured.identity !== contentsIdentity)
    return { ok: false, reason: "扫描后目录内容发生变化，请重新扫描" };
}
