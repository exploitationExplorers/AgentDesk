import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { cliTranslation } from "./i18n/i18n.js";
import { cliLocale } from "./i18n/locale.js";
import { createUi, TerminalCancelledError } from "./ui.js";
import { select } from "./terminal.js";

const CHECK_TTL_MS = 60 * 60 * 1000;
const REGISTRY = "https://registry.npmjs.org";

export function isNewerVersion(latest: string, current: string) {
  const parts = (value: string) =>
    value
      .trim()
      .replace(/^v/, "")
      .split(".")
      .map((part) => Number(/^(\d+)/.exec(part)?.[1] ?? 0));
  const left = parts(latest);
  const right = parts(current);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const delta = (left[index] ?? 0) - (right[index] ?? 0);
    if (delta !== 0) return delta > 0;
  }
  return false;
}

function readText(file: string) {
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    return "";
  }
}

function remember(home: string, file: string, text: string) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  writeFileSync(join(home, file), text, "utf8");
}

const UpdateCache = z.object({
  latest: z.string().optional().catch(undefined),
  checkedAt: z.number().optional().catch(undefined),
});

function readUpdateCache(home: string): z.infer<typeof UpdateCache> {
  try {
    const contents: unknown = JSON.parse(readText(join(home, "update-check.json")) || "{}");
    const parsed = UpdateCache.safeParse(contents);
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

async function fetchLatestVersion(name: string, fetchImpl: typeof fetch): Promise<string | null> {
  const response = await fetchImpl(`${REGISTRY}/${encodeURIComponent(name)}/latest`, {
    signal: AbortSignal.timeout(3000),
    headers: { accept: "application/json" },
  });
  if (!response.ok) throw new Error(`registry ${response.status}`);
  const result = z
    .object({ version: z.string().regex(/^\d+\.\d+\.\d+/) })
    .safeParse(await response.json());
  return result.success ? result.data.version : null;
}

async function latestVersion(
  home: string,
  name: string,
  fetchImpl: typeof fetch,
  now: () => number,
) {
  const cached = readUpdateCache(home);
  if (
    cached.latest !== undefined &&
    cached.checkedAt !== undefined &&
    now() - cached.checkedAt < CHECK_TTL_MS
  )
    return cached.latest;
  try {
    const latest = await fetchLatestVersion(name, fetchImpl);
    if (latest === null) return null;
    remember(home, "update-check.json", JSON.stringify({ latest, checkedAt: now() }));
    return latest;
  } catch {
    return cached.latest;
  }
}

export async function pendingUpdate({
  current,
  name,
  home,
  fetchImpl = fetch,
  now = Date.now,
}: {
  current: string;
  name: string;
  home: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}) {
  const skipped = readText(join(home, "update-skip"));
  const latest = await latestVersion(home, name, fetchImpl, now);
  if (!latest || !isNewerVersion(latest, current) || latest === skipped) return null;
  return latest;
}

function installGlobal(name: string, latest: string) {
  if (
    !/^[a-z0-9][a-z0-9._-]*$/.test(name) ||
    !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(latest)
  )
    return false;
  const result = spawnSync(
    "npm",
    ["install", "-g", `${name}@${latest}`, "--registry", `${REGISTRY}/`],
    { stdio: "inherit", shell: process.platform === "win32" },
  );
  return result.status === 0;
}

function relaunch() {
  return new Promise<void>((resolve) => {
    const child = spawn(process.execPath, process.argv.slice(1), {
      stdio: "inherit",
      env: { ...process.env, AGENTDESK_SKIP_UPDATE: "1" },
    });
    child.on("exit", (code) => {
      process.exitCode = code ?? 0;
      resolve();
    });
    child.on("error", () => {
      process.exitCode = 1;
      resolve();
    });
  });
}

function shouldOfferUpdate(
  command: string,
  bare: boolean,
  json: boolean | undefined,
  env: NodeJS.ProcessEnv,
) {
  const interactive = process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY;
  const watched = bare || ["init", "chat", "run"].includes(command);
  return (
    interactive &&
    watched &&
    !json &&
    !env.CI &&
    !env.AGENTDESK_SKIP_UPDATE &&
    !env.AGENTDESK_NO_UPDATE
  );
}

async function chooseUpdate(
  name: string,
  latest: string,
  env: NodeJS.ProcessEnv,
  { catalog, translate }: ReturnType<typeof cliTranslation<"cli-update">>,
) {
  try {
    return await select(
      catalog.prompt,
      [
        { label: catalog.install, value: "update", hint: `npm install -g ${name}` },
        { label: catalog.skip, value: "skip", hint: catalog.skipHint },
        { label: catalog.ignore, value: "ignore", hint: translate("ignoreHint", { latest }) },
      ],
      { env },
    );
  } catch (error) {
    if (error instanceof TerminalCancelledError) return "skip";
    throw error;
  }
}

// A successful update relaunches the CLI and makes the original invocation return.
export async function offerCliUpdate({
  current,
  name,
  home,
  command,
  bare,
  json,
  env = process.env,
}: {
  current: string;
  name: string;
  home: string;
  command: string;
  bare: boolean;
  json?: boolean;
  env?: NodeJS.ProcessEnv;
}) {
  if (!shouldOfferUpdate(command, bare, json, env)) return false;
  const latest = await pendingUpdate({ current, name, home });
  if (!latest) return false;
  const copy = cliTranslation("cli-update", cliLocale(env));
  const { catalog, translate } = copy;
  const ui = createUi({ env });
  ui.note(translate("available", { current, latest }));
  ui.note(translate("releaseNotes", { url: `https://www.npmjs.com/package/${name}/v/${latest}` }));
  const choice = await chooseUpdate(name, latest, env, copy);
  if (choice === "ignore") remember(home, "update-skip", latest);
  if (choice !== "update") return false;
  ui.note(translate("installing", { packageVersion: `${name}@${latest}` }));
  if (!installGlobal(name, latest)) {
    ui.error(catalog.failed);
    return false;
  }
  await relaunch();
  return true;
}
