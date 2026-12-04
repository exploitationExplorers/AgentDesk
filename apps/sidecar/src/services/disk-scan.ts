import { basename } from "node:path";
import type { DiskScan, DiskStatus, DiskUsageEntry } from "@agentdesk/shared";
import { newId } from "../util";
import { toDiskCandidate } from "./disk-cleanup-plan";
import { inspectVolume } from "./disk-inventory";
import { scanRecycleBin } from "./disk-recycle-bin";
import { formatBytes, isStrictChild, pathKey, type DiskEnv, type DiskLimits } from "./disk-rules";
import {
  collectDiskCandidatePaths,
  measureDiskCandidate,
  type CandidateSpec,
  type ScannedDiskItem,
} from "./disk-scan-candidates";
import { volumeForPath } from "./disk-volumes";

export interface StoredDiskScan {
  id: string;
  at: number;
  partial: boolean;
  items: ScannedDiskItem[];
  status: DiskStatus;
  usage: DiskUsageEntry[];
}

export async function scanDisk({
  status,
  env,
  limits,
  prefixes,
  systemTrash,
}: {
  status: DiskStatus;
  env: DiskEnv;
  limits: DiskLimits;
  prefixes: string[];
  systemTrash: boolean;
}): Promise<StoredDiskScan> {
  const roots = status.volumes.map((volume) => ({
    path: volume.volumePath,
    label: volume.label,
  }));
  const volume = { path: status.volumePath, label: status.label };
  const belongs = (target: string) => {
    const owner = volumeForPath(target, roots, env);
    return owner && pathKey(owner.path, env.platform) === pathKey(volume.path, env.platform);
  };
  const items: ScannedDiskItem[] = [];
  const seen = new Set<string>();
  const budget = { left: limits.maxEntries };
  let partial = false;
  let seq = 0;
  const nextId = () => `d${String(++seq).padStart(3, "0")}`;

  const consider = async (target: string, spec: CandidateSpec) => {
    if (!belongs(target)) return;
    if (budget.left <= 0) {
      partial = true;
      return;
    }
    const added = await measureDiskCandidate({
      env,
      limits,
      target,
      spec,
      prefixes,
      budget,
      nextId,
      volumePath: volume.path,
    });
    if (!added) return;
    if (!belongs(added.realPath)) return;
    if (added.truncated) partial = true;
    const key = pathKey(added.realPath, env.platform);
    // Overlapping candidates must not count the same space twice.
    if (
      seen.has(key) ||
      items.some(
        (item) =>
          item.tier !== "keep" &&
          added.tier !== "keep" &&
          (isStrictChild(item.realPath, added.realPath, env.platform) ||
            isStrictChild(added.realPath, item.realPath, env.platform)),
      )
    )
      return;
    seen.add(key);
    items.push(added);
  };

  await collectDiskCandidatePaths(env, limits, prefixes, consider);
  // Leave room to verify candidate paths from the inventory before adding them.
  const inventoryBudget = { left: Math.max(0, budget.left - 200) };
  const inventory = await inspectVolume(volume, roots, env, prefixes, limits, inventoryBudget);
  partial ||= inventory.partial;
  budget.left = Math.min(budget.left, 200) + inventoryBudget.left;
  for (const file of inventory.files) {
    await consider(file.path, {
      title: basename(file.path),
      category: "user",
      tier: file.retain ? "keep" : "optional",
      mode: "whole",
      regenerable: false,
      locked: true,
      minBytes: limits.largeFileMinBytes,
      reason: file.retain
        ? "项目、程序或数据文件，仅展示占用，建议在对应应用中管理"
        : "所选磁盘中的大文件，确认不再需要后再清理",
    });
  }
  if (systemTrash) {
    const trash = await scanRecycleBin(env, limits, nextId, status);
    if (trash) items.push(trash);
  }

  items.sort((a, b) => b.bytes - a.bytes);
  return {
    id: newId(),
    at: Date.now(),
    partial,
    items,
    status,
    usage: inventory.usage,
  };
}

export function toDiskScan(scan: StoredDiskScan): DiskScan {
  const items = scan.items.map(toDiskCandidate);
  const primaryBytes = sum(scan.items.filter((item) => item.tier === "primary"));
  const optionalBytes = sum(scan.items.filter((item) => item.tier === "optional"));
  return {
    id: scan.id,
    scannedAt: new Date(scan.at).toISOString(),
    status: scan.status,
    summary: `${scan.status.volumePath}：${summarize(scan.items, scan.partial)}${scan.usage[0] ? `。已统计的最大占用是「${scan.usage[0].title}」，约 ${formatBytes(scan.usage[0].bytes)}` : ""}`,
    items,
    usage: scan.usage,
    primaryBytes,
    optionalBytes,
    partial: scan.partial,
  };
}

function sum(items: ScannedDiskItem[]): number {
  return items.reduce((total, item) => total + item.bytes, 0);
}

function summarize(items: ScannedDiskItem[], partial: boolean): string {
  const primary = sum(items.filter((item) => item.tier === "primary"));
  const optional = sum(items.filter((item) => item.tier === "optional"));
  const head = [...items]
    .filter((item) => item.tier !== "keep")
    .sort((a, b) => b.bytes - a.bytes)[0];
  let text = `可重建缓存约 ${formatBytes(primary)}，另有 ${formatBytes(optional)} 需要你决定`;
  if (head && head.bytes > 0) text += `，最大项是「${head.title}」`;
  if (partial) text += "。部分目录未完整统计";
  return text;
}
