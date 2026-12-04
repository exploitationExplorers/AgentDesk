import { statfsSync } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import {
  AppError,
  ErrorCode,
  type DiskDirectoryUsage,
  type DiskStatus,
  type DiskVolume,
} from "@agentdesk/shared";
import { inspectVolume } from "./disk-inventory";
import { inspectDiskRepository } from "./disk-repository";
import {
  isProtectedVolumePath,
  isStrictChild,
  pathKey,
  userContentRoots,
  type DiskEnv,
  type DiskLimits,
} from "./disk-rules";
import { discoverVolumes, volumeForPath, type VolumeRoot } from "./disk-volumes";

export async function readDiskStatus(
  env: DiskEnv,
  readThresholdGB: () => number,
  volumePath?: string,
  configuredVolumes?: VolumeRoot[],
): Promise<DiskStatus> {
  let roots: VolumeRoot[];
  try {
    roots = configuredVolumes ?? (await discoverVolumes(env));
  } catch (error) {
    const message = error instanceof Error ? error.message : "无法读取磁盘空间";
    throw new AppError(ErrorCode.IntegrationFailed, message);
  }
  const thresholdBytes = readThresholdGB() * 1024 ** 3;
  const homeVolume = volumeForPath(env.home, roots, env);
  const volumes: DiskVolume[] = [];
  for (const root of roots) {
    if (
      volumes.some(
        (volume) => pathKey(volume.volumePath, env.platform) === pathKey(root.path, env.platform),
      )
    )
      continue;
    const volume = measureDiskVolume(root, root === homeVolume, thresholdBytes);
    if (volume) volumes.push(volume);
  }
  const selected = volumePath
    ? volumes.find(
        (volume) => pathKey(volume.volumePath, env.platform) === pathKey(volumePath, env.platform),
      )
    : [...volumes].sort(
        (a, b) =>
          Number(b.low) - Number(a.low) ||
          a.freeBytes / a.totalBytes - b.freeBytes / b.totalBytes ||
          Number(b.isHome) - Number(a.isHome),
      )[0];
  if (!selected) throw new AppError(ErrorCode.BadRequest, "磁盘不可用，请刷新后选择本机磁盘");
  const platform = env.platform;
  return {
    ...selected,
    platform:
      platform === "win32" || platform === "darwin" || platform === "linux" ? platform : "other",
    volumes,
  };
}

function measureDiskVolume(
  root: VolumeRoot,
  isHome: boolean,
  thresholdBytes: number,
): DiskVolume | null {
  try {
    const stats = statfsSync(root.path);
    const totalBytes = Math.max(0, Number(stats.blocks) * Number(stats.bsize));
    const freeBytes = Math.max(0, Math.min(totalBytes, Number(stats.bavail) * Number(stats.bsize)));
    if (!Number.isFinite(totalBytes) || totalBytes <= 0 || !Number.isFinite(freeBytes)) return null;
    return {
      volumePath: root.path,
      label: root.label || root.path,
      isHome,
      totalBytes,
      freeBytes,
      usedBytes: totalBytes - freeBytes,
      thresholdBytes,
      low: freeBytes < thresholdBytes,
    };
  } catch {
    // Removable disks can disconnect between discovery and measurement.
    return null;
  }
}

export async function inspectDiskDirectory(
  status: DiskStatus,
  directory: string,
  env: DiskEnv,
  limits: DiskLimits,
  prefixes: string[],
): Promise<DiskDirectoryUsage> {
  const volume = { path: status.volumePath, label: status.label };
  const roots = status.volumes.map((entry) => ({ path: entry.volumePath, label: entry.label }));
  const owner = volumeForPath(directory, roots, env);
  if (
    !isAbsolute(directory) ||
    !owner ||
    pathKey(owner.path, env.platform) !== pathKey(volume.path, env.platform)
  )
    throw new AppError(ErrorCode.BadRequest, "请选择当前磁盘内的目录");
  const target = resolve(directory);
  const { userRoot, dependencyRoot } = resolveDirectoryBoundary(target, volume, env, prefixes);
  try {
    const [stat, actual] = await Promise.all([lstat(target), realpath(target)]);
    if (!stat.isDirectory() || pathKey(actual, env.platform) !== pathKey(target, env.platform))
      throw new Error("目录无效");
    if (dependencyRoot && !(await lstat(join(dirname(dependencyRoot), "package.json"))).isFile())
      throw new Error("缺少项目清单");
    const [{ usage, partial }, git] = await Promise.all([
      inspectVolume(
        volume,
        roots,
        env,
        prefixes,
        limits,
        { left: limits.maxEntriesPerItem },
        target,
        userRoot,
        dependencyRoot,
      ),
      inspectDiskRepository(target),
    ]);
    return {
      path: target,
      usage: usage.slice(0, 200),
      partial: partial || usage.length > 200,
      git,
    };
  } catch {
    throw new AppError(ErrorCode.BadRequest, "无法读取该目录，请检查路径和访问权限");
  }
}

function resolveDirectoryBoundary(
  target: string,
  volume: VolumeRoot,
  env: DiskEnv,
  prefixes: string[],
): { userRoot?: string; dependencyRoot?: string } {
  const userRoot = userContentRoots(env).find(
    ({ path }) =>
      pathKey(path, env.platform) === pathKey(target, env.platform) ||
      isStrictChild(path, target, env.platform),
  )?.path;
  const boundary = userRoot ?? volume.path;
  let dependencyRoot: string | undefined;
  for (
    let ancestor = target;
    isStrictChild(boundary, ancestor, env.platform);
    ancestor = dirname(ancestor)
  ) {
    if (basename(ancestor).toLowerCase() === "node_modules") dependencyRoot = ancestor;
  }
  if (isProtectedVolumePath(target, boundary, env, prefixes, !!userRoot, dependencyRoot))
    throw new AppError(ErrorCode.BadRequest, "该目录不在可分析范围内");
  return { userRoot, dependencyRoot };
}
