import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const lock = JSON.parse(readFileSync(join(root, "runtime-lock.json"), "utf8"));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const NODE_LICENSE_URL = `https://raw.githubusercontent.com/nodejs/node/v${lock.nodeVersion}/LICENSE`;

export function runtimeExecutableName(target) {
  return target.startsWith("win32-") ? "node.exe" : "node";
}

export function verifyRuntimeArchive(bytes, target) {
  const record = lock.targets[target];
  if (!record?.archiveSha256 || !record.archiveRoot)
    throw new Error(`No locked runtime archive for ${target}`);
  if (digest(bytes) !== record.archiveSha256) throw new Error("Runtime archive checksum mismatch");
  return record;
}

export function lockedRuntimeIfPresent(directory, target) {
  const record = lock.targets[target];
  if (!record?.sha256) return undefined;
  const node = join(directory, runtimeExecutableName(target));
  const license = join(directory, "LICENSE");
  if (!existsSync(node) || !existsSync(license)) return undefined;
  if (digest(readFileSync(node)) !== record.sha256) return undefined;
  return { directory: resolve(directory), node, license };
}

/** 只写入已锁定的官方可执行文件与许可证，不在现有运行时目录原地覆盖。 */
export async function installRuntime({
  target = `${process.platform}-${process.arch}`,
  output = join(root, ".runtime", target),
  archive,
} = {}) {
  const record = lock.targets[target];
  if (!record?.sha256) throw new Error(`No locked runtime archive for ${target}`);
  const destination = resolve(output);
  const existing = lockedRuntimeIfPresent(destination, target);
  if (existing) return existing.directory;
  if (existsSync(destination))
    throw new Error(
      "Runtime destination exists with different or incomplete contents; use a new directory",
    );
  const bytes = archive
    ? readFileSync(archive)
    : await downloadBytes(record.url, { redirect: "error" });
  const temporary = mkdtempSync(join(tmpdir(), "agentdesk-runtime-"));
  const staging = `${destination}.install-${randomUUID()}`;
  try {
    mkdirSync(dirname(destination), { recursive: true });
    mkdirSync(staging);
    if (record.archiveRoot) {
      verifyRuntimeArchive(bytes, target);
      const archivePath = join(temporary, "node.tar.gz");
      writeFileSync(archivePath, bytes);
      execFileSync(
        "tar",
        [
          "-xzf",
          archivePath,
          "-C",
          temporary,
          `${record.archiveRoot}/bin/node`,
          `${record.archiveRoot}/LICENSE`,
        ],
        { windowsHide: true, timeout: 30_000 },
      );
      const source = join(temporary, record.archiveRoot);
      if (digest(readFileSync(join(source, "bin/node"))) !== record.sha256)
        throw new Error("Runtime executable checksum mismatch");
      cpSync(join(source, "bin/node"), join(staging, "node"));
      chmodSync(join(staging, "node"), 0o755);
      cpSync(join(source, "LICENSE"), join(staging, "LICENSE"));
    } else {
      if (digest(bytes) !== record.sha256) throw new Error("Runtime executable checksum mismatch");
      writeFileSync(join(staging, runtimeExecutableName(target)), bytes);
      cpSync(await resolveNodeLicense(), join(staging, "LICENSE"));
    }
    renameSync(staging, destination);
    return destination;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
    rmSync(staging, { recursive: true, force: true });
  }
}

export async function ensureLockedRuntime(target) {
  const record = lock.targets[target];
  if (!record?.sha256) throw new Error(`No locked runtime archive for ${target}`);
  const targetDir = join(root, ".runtime", target);
  const hostDir = join(root, ".runtime");
  const found =
    lockedRuntimeIfPresent(targetDir, target) ??
    (target === `${process.platform}-${process.arch}`
      ? lockedRuntimeIfPresent(hostDir, target)
      : undefined);
  if (found) return found;
  const installed = await installRuntime({ target, output: targetDir });
  const runtime = lockedRuntimeIfPresent(installed, target);
  if (!runtime) throw new Error(`Autoloop Node 运行时安装后仍无法校验：${target}`);
  return runtime;
}

async function resolveNodeLicense() {
  for (const directory of [join(root, ".runtime"), ...listRuntimeCacheDirs()]) {
    const license = join(directory, "LICENSE");
    if (existsSync(license)) return license;
  }
  const bytes = await downloadBytes(NODE_LICENSE_URL, { redirect: "follow" });
  const temporary = join(tmpdir(), `agentdesk-node-license-${randomUUID()}`);
  writeFileSync(temporary, bytes);
  return temporary;
}

function listRuntimeCacheDirs() {
  const cache = join(root, ".runtime");
  if (!existsSync(cache)) return [];
  return readdirSync(cache, { withFileTypes: true })
    .filter((item) => item.isDirectory())
    .map((item) => join(cache, item.name));
}

async function downloadBytes(url, { redirect }) {
  const response = await fetch(url, { redirect, signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Runtime download failed: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const options = {};
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index]?.replace(/^--/, "");
    if (!["target", "output", "archive"].includes(name) || !args[index + 1])
      throw new Error(
        "Usage: install-runtime.mjs [--target linux-x64] [--output directory] [--archive verified-download.tar.gz]",
      );
    options[name] = args[index + 1];
  }
  console.info(`Autoloop Node ${lock.nodeVersion}: ${await installRuntime(options)}`);
}
