import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, renameSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { cliTranslation } from "./i18n/i18n.js";
import { apiRequest, verifyInstance } from "./client.js";
import { createUi } from "./ui.js";
import type { CliState } from "./state.js";
import type { InstanceInfo } from "./client.js";
import { ensureHome, processAlive, readState, removeOwnedState } from "./state.js";

type ServiceStatus =
  | { status: "stopped"; stale?: boolean; state?: CliState; instance?: undefined }
  | { status: "running"; state: CliState; instance: InstanceInfo }
  | { status: "starting" | "unreachable"; state: CliState; instance?: undefined };
interface StartOptions {
  workerPath: string;
  port?: number;
  foreground?: boolean;
}

function windowsSupervisorPath(workerPath: string): string | undefined {
  if (process.platform !== "win32") return undefined;
  const packaged = join(dirname(workerPath), "autoloop", "agentdesk-supervisor.exe");
  if (existsSync(packaged)) return packaged;
  const { catalog } = cliTranslation("local-engine");
  if (existsSync(join(dirname(workerPath), "autoloop", "runtime-manifest.json")))
    throw new Error(catalog.supervisorMissing);
  const development = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "../../../crates/agentdesk-supervisor/target/debug/agentdesk-supervisor.exe",
  );
  if (existsSync(development)) return development;
  throw new Error(catalog.buildSupervisor);
}

export async function serviceStatus(home: string): Promise<ServiceStatus> {
  const state = readState(home);
  if (!state) return { status: "stopped" };
  if (!processAlive(state.pid)) return { status: "stopped", stale: true, state };
  try {
    const instance = await verifyInstance(state);
    return { status: "running", state, instance };
  } catch {
    return { status: state.port ? "unreachable" : "starting", state };
  }
}

export async function runningState(home: string, workerPath: string): Promise<CliState> {
  const result = await serviceStatus(home);
  if (result.status === "running") return result.state;
  const { catalog } = cliTranslation("local-engine");
  const started = await createUi().task(catalog.startingAutomatically, () =>
    startService(home, { workerPath }),
  );
  if (started.status !== "running") throw new Error(catalog.serviceNotReady);
  return started.state;
}

export async function startService(
  home: string,
  { workerPath, port, foreground = false }: StartOptions,
): Promise<ServiceStatus & { existing?: boolean }> {
  const current = await serviceStatus(home);
  const { catalog, translate } = cliTranslation("local-engine");
  if (current.status === "running") {
    if (port !== undefined && port > 0 && port !== current.state.port)
      throw new Error(
        translate("portConflict", { currentPort: current.state.port, requestedPort: port }),
      );
    return { ...current, existing: true };
  }
  if (current.status !== "stopped") {
    throw new Error(translate("instanceUnavailable", { pid: current.state.pid }));
  }
  if (current.state) removeOwnedState(home, current.state.instanceId);
  if (!existsSync(workerPath)) throw new Error(catalog.buildRuntime);
  ensureHome(home);
  const { instanceId, token, selectedPort, supervisor, environment, argumentsForRuntime } =
    prepareServiceLaunch(home, workerPath, port, foreground);
  if (foreground) {
    if (supervisor) await runForegroundSupervisor(supervisor, argumentsForRuntime, environment);
    else {
      const runtime = await import(pathToFileURL(workerPath).href);
      await runtime.runCliRuntime({
        home,
        instanceId,
        token,
        port: selectedPort,
        mode: "foreground",
      });
    }
    return { status: "stopped" };
  }
  return startBackgroundService(
    home,
    instanceId,
    supervisor ?? process.execPath,
    argumentsForRuntime,
    environment,
  );
}

function prepareServiceLaunch(
  home: string,
  workerPath: string,
  port: number | undefined,
  foreground: boolean,
) {
  const instanceId = randomUUID();
  const token = randomBytes(32).toString("hex");
  const selectedPort = port ?? 17891;
  const supervisor = windowsSupervisorPath(workerPath);
  const environment = {
    ...process.env,
    AGENTDESK_CLI_HOME: home,
    AGENTDESK_CLI_INSTANCE: instanceId,
    AGENTDESK_CLI_TOKEN: token,
    AGENTDESK_CLI_PORT: String(selectedPort),
    AGENTDESK_CLI_MODE: foreground ? "foreground" : "background",
    AGENTDESK_PARENT_STDIN: foreground ? "1" : "0",
  };
  const argumentsForRuntime = supervisor
    ? [
        ...(foreground ? [] : ["--daemon"]),
        "--instance-data-dir",
        join(home, "data"),
        process.execPath,
        workerPath,
      ]
    : [workerPath];
  return { instanceId, token, selectedPort, supervisor, environment, argumentsForRuntime };
}

async function runForegroundSupervisor(executable: string, args: string[], env: NodeJS.ProcessEnv) {
  const child = spawn(executable, args, {
    windowsHide: true,
    stdio: ["pipe", "inherit", "inherit"],
    env,
  });
  const stop = () => child.stdin?.end();
  child.stdin?.on("error", stop);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const { catalog } = cliTranslation("local-engine");
    await new Promise<void>((resolveStopped, reject) => {
      child.once("error", reject);
      child.once("exit", (code) => {
        if (code === 0) resolveStopped();
        else reject(new Error(catalog.serviceExited));
      });
    });
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}

async function startBackgroundService(
  home: string,
  instanceId: string,
  executable: string,
  args: string[],
  env: NodeJS.ProcessEnv,
) {
  const logPath = join(home, "daemon.log");
  if (existsSync(logPath) && statSync(logPath).size > 10 * 1024 * 1024) {
    renameSync(logPath, `${logPath}.1`);
  }
  const logFd = openSync(logPath, "a", 0o600);
  let child;
  try {
    child = spawn(executable, args, {
      detached: true,
      windowsHide: true,
      stdio: ["ignore", logFd, logFd],
      env,
    });
  } finally {
    closeSync(logFd);
  }
  let spawnError: Error | undefined;
  child.on("error", (error) => {
    spawnError = error;
  });
  child.unref();
  for (let attempt = 0; attempt < 120; attempt++) {
    if (spawnError) throw spawnError;
    const result = await serviceStatus(home);
    if (result.status === "running")
      return { ...result, existing: result.state.instanceId !== instanceId };
    if (child.exitCode !== null || child.signalCode !== null) break;
    await delay(125);
  }
  throw new Error(cliTranslation("local-engine").translate("startupFailed", { path: logPath }));
}

export async function stopService(home: string) {
  const current = await serviceStatus(home);
  if (current.status === "stopped") {
    if (current.state) removeOwnedState(home, current.state.instanceId);
    return false;
  }
  if (current.status !== "running") {
    throw new Error(cliTranslation("local-engine").catalog.identityUnverified);
  }
  await apiRequest(current.state, "/cli/shutdown", { method: "POST", body: "{}" });
  for (let attempt = 0; attempt < 100; attempt++) {
    const state = readState(home);
    if (!state || state.instanceId !== current.state.instanceId) return true;
    if (!processAlive(state.pid)) {
      removeOwnedState(home, state.instanceId);
      return true;
    }
    await delay(100);
  }
  throw new Error(cliTranslation("local-engine").catalog.shutdownPending);
}
