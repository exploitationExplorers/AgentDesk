import { createHash } from "node:crypto";
import { AppError, ErrorCode, type DiskCandidate, type DiskCleanPlan } from "@agentdesk/shared";

export type DiskScanItem = Omit<DiskCandidate, "selectable"> & { hasGit: boolean };

interface DiskCleanupPlanInput {
  scanId: string;
  volumePath: string;
  candidates: readonly DiskScanItem[];
  selectedIds: readonly string[];
  optionalAction: "trash" | "delete";
}

function isSelectable(item: DiskScanItem): boolean {
  return item.tier !== "keep" && !item.protected;
}

export function canCleanDiskCandidate(item: DiskScanItem): boolean {
  return isSelectable(item) && !item.hasGit;
}

export function toDiskCandidate(item: DiskScanItem): DiskCandidate {
  return {
    id: item.id,
    title: item.title,
    path: item.path,
    bytes: item.bytes,
    tier: item.tier,
    category: item.category,
    reason: item.reason,
    mode: item.mode,
    regenerable: item.regenerable,
    protected: item.protected,
    selectable: isSelectable(item),
    daysSinceUsed: item.daysSinceUsed,
    truncated: item.truncated,
  };
}

export function buildDiskCleanupPlan({
  scanId,
  volumePath,
  candidates,
  selectedIds,
  optionalAction,
}: DiskCleanupPlanInput): DiskCleanPlan {
  const items: DiskCleanPlan["items"] = [];
  const skipped: DiskCleanPlan["skipped"] = [];
  for (const id of [...new Set(selectedIds)].sort()) {
    const item = candidates.find((candidate) => candidate.id === id);
    if (!item || !canCleanDiskCandidate(item)) {
      skipped.push({
        id,
        path: item?.path ?? "",
        reason: item ? "这一项只展示，不会清理" : "不在本次扫描结果里",
      });
      continue;
    }
    items.push({
      id,
      path: item.path,
      title: item.title,
      bytes: item.bytes,
      mode: item.mode,
      action:
        item.mode !== "recycle" && item.tier === "optional" && optionalAction === "trash"
          ? "trash"
          : "delete",
    });
  }
  if (
    items.some((item) => item.mode === "recycle") &&
    items.some((item) => item.action === "trash")
  )
    throw new AppError(ErrorCode.BadRequest, "请分开确认移入回收站和清空回收站");
  // Preserve the field order used by confirmation tokens issued for the current scan.
  const token = createHash("sha256")
    .update(JSON.stringify([scanId, volumePath, items, skipped]))
    .digest("hex");
  return { token, volumePath, items, skipped };
}
