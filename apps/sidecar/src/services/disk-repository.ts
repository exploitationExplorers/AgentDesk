import { execFile } from "node:child_process";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { DiskDirectoryUsage } from "@agentdesk/shared";

const execFileAsync = promisify(execFile);

export async function inspectDiskRepository(directory: string): Promise<DiskDirectoryUsage["git"]> {
  const marker = await lstat(join(directory, ".git")).catch(() => undefined);
  if (!marker?.isDirectory() && !marker?.isFile()) return undefined;
  try {
    const options = { timeout: 2500, windowsHide: true, maxBuffer: 256 * 1024 };
    const config = await execFileAsync(
      "git",
      ["-C", directory, "config", "--name-only", "--null", "--list"],
      options,
    );
    // status 可能调用仓库配置的外部 clean filter。遇到这种仓库只报告无法核对。
    if (config.stdout.split("\0").some((key) => key.startsWith("filter."))) return null;
    const { stdout } = await execFileAsync(
      "git",
      [
        "--no-optional-locks",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.untrackedCache=false",
        "-c",
        "core.hooksPath=",
        "-C",
        directory,
        "status",
        "--porcelain=v2",
        "--branch",
        "--untracked-files=normal",
        "--ignore-submodules=all",
      ],
      options,
    );
    const lines = stdout.split("\n");
    const ahead = /^# branch\.ab \+(\d+) -\d+\r?$/m.exec(stdout);
    return {
      dirty: lines.some((line) => /^[12u?] /.test(line)),
      ahead: ahead ? Number(ahead[1]) : null,
    };
  } catch {
    return null;
  }
}
