import { lstat, realpath } from "node:fs/promises";
import { join } from "node:path";
import type { DiskStatus } from "@agentdesk/shared";
import { measureDiskItem } from "./disk-measurement";
import { pathKey, type DiskEnv, type DiskLimits } from "./disk-rules";
import type { ScannedDiskItem } from "./disk-scan-candidates";
import { windowsRecycleState } from "./disk-system";

export async function scanRecycleBin(
  env: DiskEnv,
  limits: DiskLimits,
  nextId: () => string,
  status: DiskStatus,
): Promise<ScannedDiskItem | null> {
  if (env.platform === "win32") return scanWindowsRecycleBin(status, limits, nextId);
  if (env.platform !== "darwin" || !status.isHome) return null;
  const trash = join(env.home, ".Trash");
  try {
    const st = await lstat(trash);
    if (!st.isDirectory() || st.isSymbolicLink()) return null;
    const realPath = await realpath(trash);
    if (pathKey(realPath, "darwin") !== pathKey(trash, "darwin")) return null;
    const measured = await measureDiskItem(realPath, { left: limits.maxEntriesPerItem });
    if (!measured || measured.truncated || measured.bytes < limits.knownMinBytes) return null;
    return {
      ...recycleItem(
        nextId(),
        "废纸篓",
        trash,
        measured.bytes,
        "清空废纸篓后，里面的文件将无法找回",
      ),
      contentsIdentity: measured.identity,
    };
  } catch {
    return null;
  }
}

async function scanWindowsRecycleBin(
  status: DiskStatus,
  limits: DiskLimits,
  nextId: () => string,
): Promise<ScannedDiskItem | null> {
  const state = await windowsRecycleState(status.volumePath);
  if (!state || state.bytes < limits.knownMinBytes) return null;
  return {
    ...recycleItem(
      nextId(),
      `${status.volumePath} 回收站`,
      join(status.volumePath, "$RECYCLE.BIN"),
      state.bytes,
      `回收站包含 ${state.items} 项。清空后无法从资源管理器找回`,
    ),
    contentsIdentity: String(state.items),
  };
}

function recycleItem(
  id: string,
  title: string,
  path: string,
  bytes: number,
  reason: string,
): ScannedDiskItem {
  return {
    id,
    title,
    path,
    realPath: path,
    bytes,
    tier: "optional",
    ruleTier: "optional",
    category: "system",
    reason,
    mode: "recycle",
    regenerable: false,
    protected: false,
    locked: true,
    hasGit: false,
    daysSinceUsed: null,
    truncated: false,
  };
}

export async function readRecycleBinBytes(
  env: DiskEnv,
  limits: DiskLimits,
  volumePath: string,
  item: ScannedDiskItem,
): Promise<number | null> {
  if (env.platform === "win32") {
    const state = await windowsRecycleState(volumePath);
    return state && String(state.items) === item.contentsIdentity ? state.bytes : null;
  }
  if (env.platform !== "darwin") return null;
  const measured = await measureDiskItem(item.path, { left: limits.maxEntriesPerItem });
  return measured && !measured.truncated && measured.identity === item.contentsIdentity
    ? measured.bytes
    : null;
}
