import type { ModelResolver } from "@agentdesk/agent-core";
import {
  AppError,
  ErrorCode,
  type DiskCleanCommitRequest,
  type DiskCleanPlan,
  type DiskCleanRequest,
  type DiskCleanResult,
  type DiskDirectoryUsage,
  type DiskScan,
  type DiskStatus,
} from "@agentdesk/shared";
import { executeDiskCleanupItem } from "./disk-cleanup-execution";
import { buildDiskCleanupPlan } from "./disk-cleanup-plan";
import { inspectDiskDirectory, readDiskStatus } from "./disk-inspection";
import { requestDiskReview } from "./disk-review";
import {
  applyTierGuard,
  DEFAULT_DISK_LIMITS,
  detectDiskEnv,
  protectedPrefixes,
  type DiskEnv,
  type DiskLimits,
} from "./disk-rules";
import { scanDisk, toDiskScan, type StoredDiskScan } from "./disk-scan";
import { revealDiskItem } from "./disk-system";
import type { VolumeRoot } from "./disk-volumes";
import type { SettingsService } from "./settings";

const SCAN_TTL_MS = 30 * 60_000;

export interface DiskServiceOptions {
  env?: DiskEnv;
  limits?: DiskLimits;
  extraProtected?: string[];
  // Tests can disable access to the host recycle bin.
  systemTrash?: boolean;
  // Tests can scope volume discovery to temporary directories.
  volumes?: VolumeRoot[];
}

// Owns the current scan and prevents overlapping cleanup commits.
export class DiskService {
  private readonly env: DiskEnv;
  private readonly limits: DiskLimits;
  private readonly extraProtected: string[];
  private readonly systemTrash: boolean;
  private readonly volumes?: VolumeRoot[];
  private latest: StoredDiskScan | null = null;
  private cleaning = false;

  constructor(
    private readonly settings: SettingsService,
    private readonly providers: ModelResolver,
    options: DiskServiceOptions = {},
  ) {
    this.env = options.env ?? detectDiskEnv();
    this.limits = options.limits ?? DEFAULT_DISK_LIMITS;
    this.extraProtected = options.extraProtected ?? [];
    this.systemTrash = options.systemTrash ?? true;
    this.volumes = options.volumes;
  }

  status(volumePath?: string): Promise<DiskStatus> {
    return readDiskStatus(
      this.env,
      () => this.settings.get().diskThresholdGB,
      volumePath,
      this.volumes,
    );
  }

  current(): DiskScan | null {
    const scan = this.freshScan();
    return scan ? toDiskScan(scan) : null;
  }

  async inspectDirectory(volumePath: string, directory: string): Promise<DiskDirectoryUsage> {
    const status = await this.status(volumePath);
    return inspectDiskDirectory(status, directory, this.env, this.limits, this.prefixes());
  }

  async scan(volumePath?: string): Promise<DiskScan> {
    if (this.cleaning) throw new AppError(ErrorCode.Conflict, "清理完成后再扫描磁盘");
    const status = await this.status(volumePath);
    const stored = await scanDisk({
      status,
      env: this.env,
      limits: this.limits,
      prefixes: this.prefixes(),
      systemTrash: this.systemTrash,
    });
    if (this.cleaning) throw new AppError(ErrorCode.Conflict, "清理完成后再扫描磁盘");
    this.latest = stored;
    return toDiskScan(stored);
  }

  async review(scanId: string): Promise<DiskScan> {
    const scan = this.requireScan(scanId);
    const parsed = await requestDiskReview(this.providers, scan);
    this.requireScan(scanId);
    if (this.cleaning) throw new AppError(ErrorCode.Conflict, "清理期间无法修改本次建议");
    const byId = new Map(parsed.items.map((item) => [item.id, item]));
    for (const item of scan.items) {
      const suggestion = byId.get(item.id);
      item.tier = applyTierGuard(item, suggestion?.tier);
      if (suggestion?.title) item.title = suggestion.title.trim().slice(0, 40);
      if (suggestion?.reason) item.reason = suggestion.reason.trim().slice(0, 80);
    }
    const published = toDiskScan(scan);
    const summary = parsed.summary.trim();
    if (summary) published.summary = summary.slice(0, 120);
    return published;
  }

  planClean(input: DiskCleanRequest): DiskCleanPlan {
    const scan = this.requireScan(input.scanId);
    return buildDiskCleanupPlan({
      scanId: scan.id,
      volumePath: scan.status.volumePath,
      candidates: scan.items,
      selectedIds: input.ids,
      optionalAction: this.settings.get().diskOptionalAction,
    });
  }

  confirmClean(input: DiskCleanCommitRequest): DiskCleanPlan {
    const plan = this.planClean(input);
    if (plan.token !== input.planToken)
      throw new AppError(ErrorCode.Conflict, "清理清单已变化，请重新预览并确认");
    return plan;
  }

  async clean(input: DiskCleanCommitRequest): Promise<DiskCleanResult> {
    if (this.cleaning) throw new AppError(ErrorCode.Conflict, "正在处理另一份清理清单");
    this.cleaning = true;
    try {
      const scan = this.requireScan(input.scanId);
      const before = await this.status(scan.status.volumePath);
      const plan = this.confirmClean(input);
      const result: DiskCleanResult = {
        freedBytes: 0,
        freeBytesBefore: before.freeBytes,
        cleaned: [],
        skipped: plan.skipped,
      };
      for (const entry of plan.items) {
        const item = scan.items.find((candidate) => candidate.id === entry.id)!;
        const outcome = await executeDiskCleanupItem({
          item,
          action: entry.action,
          volumePath: scan.status.volumePath,
          volumes: before.volumes,
          env: this.env,
          limits: this.limits,
          extraProtected: this.extraProtected,
        });
        if (!outcome.ok) {
          result.skipped.push({ id: item.id, path: item.path, reason: outcome.reason });
          continue;
        }
        result.cleaned.push({
          id: item.id,
          path: item.path,
          bytes: item.bytes,
          action: outcome.action,
        });
        if (outcome.action === "delete") result.freedBytes += item.bytes;
        item.bytes = 0;
        item.tier = "keep";
        item.ruleTier = "keep";
      }
      const after = await this.status(scan.status.volumePath).catch(() => undefined);
      if (after) result.freeBytesAfter = after.freeBytes;
      return result;
    } finally {
      this.cleaning = false;
    }
  }

  reveal(scanId: string, id: string): void {
    const scan = this.requireScan(scanId);
    const item = scan.items.find((candidate) => candidate.id === id);
    if (!item) throw new AppError(ErrorCode.NotFound, "扫描结果里没有这一项");
    revealDiskItem(this.env, item.path, item.mode === "recycle");
  }

  private prefixes(): string[] {
    return protectedPrefixes(this.env, this.extraProtected);
  }

  private freshScan(): StoredDiskScan | null {
    if (!this.latest) return null;
    if (Date.now() - this.latest.at > SCAN_TTL_MS) {
      this.latest = null;
      return null;
    }
    return this.latest;
  }

  private requireScan(scanId: string): StoredDiskScan {
    const scan = this.freshScan();
    if (!scan || scan.id !== scanId) {
      throw new AppError(ErrorCode.BadRequest, "扫描结果已过期，请重新扫描");
    }
    return scan;
  }
}

export { formatBytes } from "./disk-rules";
