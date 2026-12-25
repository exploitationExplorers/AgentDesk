import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type BuildOptions } from "esbuild";
import { copyAutoloopRuntime } from "../../../packages/autoloop-runtime/scripts/build.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sidecar = resolve(root, "../sidecar");
const dist = process.env.AGENTDESK_CLI_BUILD_DIR
  ? resolve(process.env.AGENTDESK_CLI_BUILD_DIR)
  : join(root, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
const hostTarget = `${process.platform}-${process.arch}`;
const autoloopTargets = process.env.AGENTDESK_CLI_AUTOLOOP_TARGETS
  ? process.env.AGENTDESK_CLI_AUTOLOOP_TARGETS.split(",")
      .map((target) => target.trim())
      .filter(Boolean)
  : [...new Set([hostTarget, "win32-x64"])];
await copyAutoloopRuntime(join(dist, "autoloop"), { targets: autoloopTargets });

const options: BuildOptions = {
  bundle: true,
  platform: "node",
  target: "node22.12",
  format: "esm",
  sourcemap: false,
  legalComments: "eof",
  logLevel: "info",
  jsx: "automatic",
};

await build({
  ...options,
  entryPoints: [join(root, "src/index.ts")],
  outfile: join(dist, "index.mjs"),
  // Ink 仅在 DEV=true 且 devtools 可达时才真正调用该可选集成；单文件 bundle 下其静态 import
  // 仍会被 esbuild 提升解析，所以用空实现 shim 代替未安装的开发期依赖。
  alias: { "react-devtools-core": join(root, "scripts/shims/react-devtools-core.ts") },
  // Ink 的依赖链（signal-exit 等，用于进程退出时恢复终端光标/状态）里有对 Node 内置模块
  // （assert/events）的 require() 调用；纯 ESM bundle 下 esbuild 把它转成 __require()，
  // 运行时没有真正的 require 可用就会抛 "Dynamic require of ... is not supported"，
  // 用和 runtime.mjs 同款的 banner 提供一个基于 createRequire 的真实 require。
  banner: {
    js: [
      "import { createRequire as __cr } from 'node:module';",
      "const require = __cr(import.meta.url);",
    ].join("\n"),
  },
});
await build({
  ...options,
  entryPoints: [join(root, "src/runtime.ts")],
  outfile: join(dist, "runtime.mjs"),
  external: ["better-sqlite3", "playwright-core"],
  banner: {
    js: [
      "import { createRequire as __cr } from 'node:module';",
      "import { fileURLToPath as __fu } from 'node:url';",
      "import { dirname as __dn } from 'node:path';",
      "const require = __cr(import.meta.url);",
      "const __filename = __fu(import.meta.url);",
      "const __dirname = __dn(__filename);",
    ].join("\n"),
  },
});

const skills: unknown = JSON.parse(
  readFileSync(join(sidecar, "scripts/public-skills.json"), "utf8"),
);
if (!Array.isArray(skills)) throw new Error("公开技能清单必须是数组。");
for (const name of skills) {
  if (typeof name !== "string" || !/^[a-z0-9-]+$/.test(name)) throw new Error("公开技能名称无效。");
  cpSync(join(sidecar, "skills", name), join(dist, "skills", name), { recursive: true });
}
mkdirSync(join(dist, "scripts"), { recursive: true });
await build({
  ...options,
  entryPoints: [join(sidecar, "scripts/ai-commit-worker.ts")],
  outfile: join(dist, "scripts/ai-commit-worker.mjs"),
});
// 终端组件打入 bundle，同时保留其上游许可。
mkdirSync(join(dist, "licenses"), { recursive: true });
cpSync(
  join(root, "node_modules/@voidzero-dev/vite-plus-prompts/LICENSE"),
  join(dist, "licenses/vite-plus-prompts-LICENSE.txt"),
);
cpSync(
  join(root, "node_modules/@modelcontextprotocol/sdk/LICENSE"),
  join(dist, "licenses/modelcontextprotocol-sdk-LICENSE.txt"),
);
const requireCli = createRequire(join(root, "package.json"));
const requirePrompts = createRequire(requireCli.resolve("@voidzero-dev/vite-plus-prompts"));
for (const [name, license] of [
  ["@clack/core", "LICENSE"],
  ["picocolors", "LICENSE"],
  ["sisteransi", "license"],
] as const) {
  let packageRoot = dirname(requirePrompts.resolve(name));
  while (!existsSync(join(packageRoot, "package.json"))) {
    const parent = dirname(packageRoot);
    if (parent === packageRoot) throw new Error(`找不到 ${name} 的许可目录。`);
    packageRoot = parent;
  }
  cpSync(
    join(packageRoot, license),
    join(dist, "licenses", `${name.replaceAll(/[@/]/g, "-")}-LICENSE.txt`),
  );
}
// Ink 交互式会话打入 bundle 的纯 JS 依赖，同样保留其上游许可。
for (const [name, license] of [
  ["ink", "license"],
  ["ink-text-input", "license"],
  ["marked", "LICENSE.md"],
  ["marked-terminal", "LICENSE"],
  ["react", "LICENSE"],
] as const) {
  cpSync(
    join(root, "node_modules", name, license),
    join(dist, "licenses", `${name.replaceAll(/[@/]/g, "-")}-LICENSE.txt`),
  );
}
// 在桌面包的依赖上下文中构建同一套工作台，不附带 Vite 开发服务器。
const desktop = resolve(root, "../desktop");
const requireDesktop = createRequire(join(desktop, "package.json"));
const buildWeb = join(dirname(requireDesktop.resolve("vite-plus/package.json")), "bin/vp");
execFileSync(
  process.execPath,
  [buildWeb, "build", "--mode", "cli", "--outDir", join(dist, "web"), "--emptyOutDir"],
  { cwd: desktop, stdio: "inherit", windowsHide: true },
);
console.info("CLI 与浏览器工作台已生成；Node 与原生依赖由安装目标提供。");
