import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";
import { ensureLockedRuntime, runtimeExecutableName } from "./install-runtime.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PINNED_NODE = "24.11.1";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function resolveAutoloopTargets(
  options = {},
  platform = process.platform,
  arch = process.arch,
) {
  if (options.targets?.length) return [...new Set(options.targets)];
  return [`${platform}-${arch}`];
}

/** sidecar 与 CLI 构建共用；Hub 自带 Node，与 better-sqlite3 的 ABI 分离。 */
export async function copyAutoloopRuntime(targetDirectory, options = {}) {
  const runtimeLock = JSON.parse(readFileSync(join(root, "runtime-lock.json"), "utf8"));
  const hostTarget = `${process.platform}-${process.arch}`;
  const targets = resolveAutoloopTargets(options);
  if (!targets.includes(hostTarget))
    throw new Error(`Autoloop 打包必须包含构建机运行时 ${hostTarget}`);
  for (const target of targets) {
    const lockedTarget = runtimeLock.targets[target];
    if (!lockedTarget || runtimeLock.nodeVersion !== PINNED_NODE)
      throw new Error(`Autoloop 尚未锁定 ${target} 的发行运行时`);
  }

  const runtimes = {};
  for (const target of targets) {
    const runtime =
      target === hostTarget && options.nodePath
        ? { node: options.nodePath, license: join(dirname(options.nodePath), "LICENSE") }
        : target === hostTarget && process.env.AGENTDESK_AUTOLOOP_NODE
          ? {
              node: process.env.AGENTDESK_AUTOLOOP_NODE,
              license: join(dirname(process.env.AGENTDESK_AUTOLOOP_NODE), "LICENSE"),
            }
          : await ensureLockedRuntime(target);
    if (!existsSync(runtime.node))
      throw new Error(
        `缺少 Autoloop Node ${PINNED_NODE}（${target}）。请运行 pnpm --filter @agentdesk/autoloop-runtime install:runtime。`,
      );
    if (digest(readFileSync(runtime.node)) !== runtimeLock.targets[target].sha256)
      throw new Error(`Autoloop Node 运行时与官方 SHA256 不匹配：${target}`);
    if (!existsSync(runtime.license)) throw new Error("Autoloop Node 运行时必须附带官方 LICENSE");
    runtimes[target] = runtime;
  }

  const hostRuntime = runtimes[hostTarget];
  const probe = JSON.parse(
    execFileSync(
      hostRuntime.node,
      [
        "-p",
        "JSON.stringify({nodeVersion:process.versions.node,sqliteVersion:process.versions.sqlite,modules:process.versions.modules,platform:process.platform,arch:process.arch})",
      ],
      { encoding: "utf8", windowsHide: true },
    ),
  );
  if (
    probe.nodeVersion !== PINNED_NODE ||
    probe.platform !== process.platform ||
    probe.arch !== process.arch
  )
    throw new Error(
      `Autoloop 必须使用 ${PINNED_NODE} / ${process.platform} / ${process.arch}，实际为 ${probe.nodeVersion} / ${probe.platform} / ${probe.arch}`,
    );
  mkdirSync(targetDirectory, { recursive: true });
  const upstream = JSON.parse(readFileSync(join(root, "upstream-manifest.json"), "utf8"));
  for (const [file, hashes] of Object.entries(upstream.files)) {
    if (digest(readFileSync(join(root, "vendor", file))) !== hashes.sha256)
      throw new Error(`Autoloop 上游文件未匹配补丁清单：${file}`);
  }
  for (const file of ["LICENSE.upstream", "upstream-manifest.json", "runtime-lock.json"])
    cpSync(join(root, file), join(targetDirectory, file));
  cpSync(join(root, "vendor"), join(targetDirectory, "vendor"), { recursive: true });
  // npm 安装目录位于 node_modules；Node 不在那里剥除 TS。保留模块目录，
  // 使上游以 import.meta.url 定位 SQL/JSON 资源的语义在编译后保持一致。
  const rewriteImports = (source) =>
    source.replace(/\b(from\s+|import\s*\(\s*)(["'])(\.[^"']+)\.ts\2/g, "$1$2$3.mjs$2");
  writeFileSync(
    join(targetDirectory, "host.mjs"),
    rewriteImports(readFileSync(join(root, "host.mjs"), "utf8")),
  );
  for (const file of Object.keys(upstream.files).filter((path) => path.endsWith(".ts"))) {
    const source = rewriteImports(readFileSync(join(root, "vendor", file), "utf8"));
    const result = transformSync(source, {
      loader: "ts",
      format: "esm",
      target: "node24",
      legalComments: "eof",
    });
    writeFileSync(join(targetDirectory, "vendor", file.replace(/\.ts$/, ".mjs")), result.code);
  }
  cpSync(join(root, "patches"), join(targetDirectory, "patches"), { recursive: true });
  for (const target of targets) {
    cpSync(runtimes[target].node, join(targetDirectory, runtimeExecutableName(target)));
  }
  cpSync(hostRuntime.license, join(targetDirectory, "Node-LICENSE.txt"));
  if (targets.some((target) => target.startsWith("win32-")))
    await copyWindowsSupervisor(targetDirectory, runtimeLock);
  const files = {};
  const visit = (directory, prefix = "") => {
    for (const item of readdirSync(directory, { withFileTypes: true })) {
      const key = `${prefix}${item.name}`;
      if (item.isDirectory()) visit(join(directory, item.name), `${key}/`);
      else if (item.name !== "runtime-manifest.json")
        files[key] = digest(readFileSync(join(directory, item.name)));
    }
  };
  visit(targetDirectory);
  const manifest = {
    schemaVersion: 1,
    upstreamCommit: "22312e16419fc9f542a58044cfbb76f4aec80623",
    ...probe,
    targets,
    files,
  };
  writeFileSync(
    join(targetDirectory, "runtime-manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  return manifest;
}

async function copyWindowsSupervisor(targetDirectory, runtimeLock) {
  const supervisor = resolve(root, "../../crates/agentdesk-supervisor");
  if (process.platform === "win32") {
    execFileSync(
      "cargo",
      ["build", "--manifest-path", join(supervisor, "Cargo.toml"), "--release", "--locked"],
      { windowsHide: true, stdio: "inherit" },
    );
    cpSync(
      join(supervisor, "target/release/agentdesk-supervisor.exe"),
      join(targetDirectory, "agentdesk-supervisor.exe"),
    );
    return;
  }
  const record = runtimeLock.windowsSupervisor;
  if (!record?.url || !record.sha256 || !record.archivePath)
    throw new Error("Autoloop 尚未锁定 Windows Supervisor，无法在非 Windows 上打包 CLI");
  const cached = join(root, ".runtime/agentdesk-supervisor.exe");
  const requested = process.env.AGENTDESK_WINDOWS_SUPERVISOR;
  if (requested) {
    if (!existsSync(requested) || digest(readFileSync(requested)) !== record.sha256)
      throw new Error("AGENTDESK_WINDOWS_SUPERVISOR 与锁定 SHA256 不匹配");
    cpSync(requested, join(targetDirectory, "agentdesk-supervisor.exe"));
    return;
  }
  const source = [
    cached,
    join(supervisor, "target/x86_64-pc-windows-gnu/release/agentdesk-supervisor.exe"),
    join(supervisor, "target/x86_64-pc-windows-msvc/release/agentdesk-supervisor.exe"),
  ].find((path) => existsSync(path) && digest(readFileSync(path)) === record.sha256);
  if (source) {
    cpSync(source, join(targetDirectory, "agentdesk-supervisor.exe"));
    return;
  }
  mkdirSync(dirname(cached), { recursive: true });
  await downloadLockedSupervisor(record, cached);
  cpSync(cached, join(targetDirectory, "agentdesk-supervisor.exe"));
}

async function downloadLockedSupervisor(record, destination) {
  const response = await fetch(record.url, {
    redirect: "follow",
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error(`Windows Supervisor 下载失败：HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const temporary = mkdtempSync(join(tmpdir(), "agentdesk-supervisor-"));
  try {
    const archive = join(temporary, "package.tgz");
    writeFileSync(archive, bytes);
    execFileSync("tar", ["-xzf", archive, "-C", temporary, record.archivePath], {
      windowsHide: true,
      timeout: 30_000,
    });
    const extracted = join(temporary, record.archivePath);
    if (!existsSync(extracted) || digest(readFileSync(extracted)) !== record.sha256)
      throw new Error("Windows Supervisor 与锁定 SHA256 不匹配");
    cpSync(extracted, destination);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await copyAutoloopRuntime(join(root, "dist"));
  console.info(`Autoloop Hub 已打包：Node ${result.nodeVersion} / SQLite ${result.sqliteVersion}`);
}
