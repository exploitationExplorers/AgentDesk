import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import type { Provider } from "@agentdesk/shared";
import { apiRequest } from "./client.js";
import { cliTranslation } from "./i18n/i18n.js";
import { serviceStatus } from "./lifecycle.js";
import { createUi, nextCommand } from "./ui.js";

interface DiagnosticCheck {
  name: string;
  ok: boolean;
  detail: string;
}

type DiagnosticsCopy = ReturnType<typeof cliTranslation<"diagnostics">>;

function checkNode(): DiagnosticCheck {
  const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
  return {
    name: "Node.js",
    ok: major > 22 || (major === 22 && minor >= 12),
    detail: process.version,
  };
}

function checkGit(catalog: DiagnosticsCopy["catalog"]): DiagnosticCheck {
  try {
    const detail = execFileSync("git", ["--version"], { encoding: "utf8", windowsHide: true });
    return { name: "Git", ok: true, detail: detail.trim() };
  } catch {
    return { name: "Git", ok: false, detail: catalog.installGit };
  }
}

function checkSqlite(workerPath: string, { catalog, translate }: DiagnosticsCopy): DiagnosticCheck {
  const name = catalog.sqliteModule;
  try {
    // Resolve from the packaged runtime so the probe uses the same native module as the worker.
    const Database = createRequire(workerPath)("better-sqlite3") as new (path: string) => {
      close(): void;
    };
    const database = new Database(":memory:");
    database.close();
    return { name, ok: true, detail: catalog.sqliteMatches };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { name, ok: false, detail: translate("sqliteRebuild", { detail }) };
  }
}

async function checkService(home: string, { catalog, translate }: DiagnosticsCopy) {
  const service = await serviceStatus(home);
  const checks: DiagnosticCheck[] = [
    { name: catalog.service, ok: service.status === "running", detail: service.status },
  ];
  if (service.status === "running") {
    const health = await (
      await apiRequest<{ ok: boolean; secretBackend: string }>(service.state, "/health")
    ).json();
    const providers = await (await apiRequest<Provider[]>(service.state, "/providers")).json();
    checks.push({ name: catalog.database, ok: health.ok === true, detail: health.secretBackend });
    const count = providers.filter((provider) => provider.enabled).length;
    checks.push({
      name: catalog.modelConfiguration,
      ok: count > 0,
      detail: translate("enabledModels", { count }),
    });
  }
  return { running: service.status === "running", checks };
}

export async function doctor(home: string, workerPath: string, json?: boolean) {
  // Existing JSON clients receive the original check labels and details in every locale.
  const copy = cliTranslation("diagnostics", json ? "zh-CN" : undefined);
  const { catalog, translate } = copy;
  const workerExists = existsSync(workerPath);
  const checks: DiagnosticCheck[] = [
    checkNode(),
    checkGit(catalog),
    {
      name: catalog.runtimeFiles,
      ok: workerExists,
      detail: workerExists ? catalog.runtimeReady : catalog.buildRuntime,
    },
    checkSqlite(workerPath, copy),
  ];
  const { running, checks: serviceChecks } = await checkService(home, copy);
  checks.push(...serviceChecks);
  const ok = checks.every((check) => check.ok);
  if (json) {
    console.info(JSON.stringify({ ok, checks }, null, 2));
    return ok;
  }
  const ui = createUi({ stream: process.stdout });
  ui.header(catalog.title);
  for (const check of checks) {
    const text = translate("checkResult", { name: check.name, detail: check.detail });
    if (check.ok) ui.success(text);
    else ui.error(text);
  }
  ui.note(translate("dataDirectory", { home }));
  if (!running) ui.note(translate("startService", { command: nextCommand("start", home) }));
  else if (!ok) ui.note(translate("configureModels", { command: nextCommand("init", home) }));
  ui.outro(ok ? catalog.passed : catalog.followInstructions);
  return ok;
}
