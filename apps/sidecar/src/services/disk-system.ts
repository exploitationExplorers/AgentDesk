import { execFile, spawn } from "node:child_process";
import { readdir, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { pathKey, type DiskEnv } from "./disk-rules";

const execFileAsync = promisify(execFile);

export async function removeContents(dir: string): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  let removed = 0;
  let failed = 0;
  for (const entry of entries) {
    const child = join(dir, entry.name);
    try {
      await rm(child, { recursive: !entry.isSymbolicLink(), force: true });
      removed += 1;
    } catch {
      failed += 1;
    }
  }
  if (failed > 0)
    throw new Error(
      removed === 0
        ? "文件正在使用，没有删除任何内容"
        : `仅处理了 ${removed} 项，另有 ${failed} 项无法删除`,
    );
}

export async function moveToTrash(target: string, platform: NodeJS.Platform): Promise<void> {
  if (platform === "win32") {
    await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        [
          "Add-Type -AssemblyName Microsoft.VisualBasic",
          "$path = $env:AGENTDESK_TRASH_PATH",
          "if (-not (Test-Path -LiteralPath $path)) { exit 2 }",
          "if ((Get-Item -LiteralPath $path).PSIsContainer) {",
          "  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($path, 'OnlyErrorDialogs', 'SendToRecycleBin')",
          "} else {",
          "  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($path, 'OnlyErrorDialogs', 'SendToRecycleBin')",
          "}",
        ].join("\n"),
      ],
      {
        windowsHide: true,
        timeout: 60_000,
        env: { ...process.env, AGENTDESK_TRASH_PATH: target },
      },
    );
    return;
  }
  if (platform === "darwin") {
    if (/["\r\n]/.test(target)) throw new Error("路径包含无法安全移交废纸篓的字符");
    await execFileAsync(
      "osascript",
      ["-e", `tell application "Finder" to delete POSIX file ${JSON.stringify(target)}`],
      { timeout: 60_000 },
    );
    return;
  }
  throw new Error("当前系统没有回收站，请在设置里改成直接删除");
}

export async function windowsRecycleState(
  volumePath: string,
): Promise<{ bytes: number; items: number } | null> {
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        [
          "Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class AgentDeskRecycle { [StructLayout(LayoutKind.Sequential, Pack=8)] public struct Info { public int cbSize; public long bytes; public long items; } [DllImport(\"shell32.dll\", CharSet=CharSet.Unicode)] public static extern int SHQueryRecycleBin(string root, ref Info info); }'",
          "$info = New-Object AgentDeskRecycle+Info",
          "$info.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf($info)",
          "if ([AgentDeskRecycle]::SHQueryRecycleBin($env:AGENTDESK_RECYCLE_ROOT, [ref]$info) -ne 0) { exit 1 }",
          "'{0} {1}' -f $info.bytes, $info.items",
        ].join("\n"),
      ],
      {
        windowsHide: true,
        timeout: 20_000,
        env: { ...process.env, AGENTDESK_RECYCLE_ROOT: volumePath },
      },
    );
    const match = /^(\d+) (\d+)$/.exec(String(stdout).trim());
    if (!match) return null;
    const bytes = Number(match[1]);
    const items = Number(match[2]);
    return Number.isSafeInteger(bytes) && Number.isSafeInteger(items) ? { bytes, items } : null;
  } catch {
    return null;
  }
}

export async function emptyTrash(
  env: DiskEnv,
  volumePath: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    if (env.platform === "win32") {
      await execFileAsync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "Clear-RecycleBin -DriveLetter $env:AGENTDESK_RECYCLE_DRIVE -Force -ErrorAction Stop",
        ],
        {
          windowsHide: true,
          timeout: 60_000,
          env: { ...process.env, AGENTDESK_RECYCLE_DRIVE: volumePath[0] },
        },
      );
      return { ok: true };
    }
    if (env.platform === "darwin") {
      const trash = join(env.home, ".Trash");
      const realPath = await realpath(trash);
      if (pathKey(realPath, "darwin") !== pathKey(trash, "darwin")) {
        return { ok: false, reason: "废纸篓路径异常" };
      }
      await removeContents(realPath);
      return { ok: true };
    }
    return { ok: false, reason: "当前系统没有回收站清理" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "无法清空回收站";
    return { ok: false, reason: message };
  }
}

export function revealDiskItem(env: DiskEnv, path: string, recycle: boolean): void {
  if (recycle && env.platform === "win32") {
    openDetached("explorer.exe", ["shell:RecycleBinFolder"]);
    return;
  }
  const target = recycle ? join(env.home, ".Trash") : path;
  if (env.platform === "win32") {
    openDetached("explorer.exe", [`/select,${target}`]);
    return;
  }
  if (env.platform === "darwin") {
    openDetached("open", ["-R", target]);
    return;
  }
  openDetached("xdg-open", [target]);
}

function openDetached(command: string, args: string[]): void {
  const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
  child.unref();
}
