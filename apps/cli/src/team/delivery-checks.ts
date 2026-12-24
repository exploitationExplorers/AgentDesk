import type { TeamDelivery } from "@agentdesk/shared";
import { cliTranslation } from "../i18n/i18n.js";
import { gitCommand } from "./checkout.js";
import { assertDeliveryContainsNoCredentials } from "./delivery-security.js";
import type { ExecutionSink } from "./execution.js";
import type { LocalTeamRunner } from "./runner.js";
import { runTeamProcess } from "./runner-process.js";

export interface CheckRepair {
  name: string;
  exitCode: number;
  hint: string;
}

interface DeliveryVerification {
  cwd: string;
  baseRevision: string;
  config: LocalTeamRunner;
  signal: AbortSignal;
  progress: (message: string) => void;
  emit?: ExecutionSink;
  repair?: (failure: CheckRepair) => Promise<void>;
  renewLease?: (progress: string) => Promise<void>;
}

async function cleanRevision({ cwd, signal }: DeliveryVerification, expected?: string) {
  const { catalog } = cliTranslation("team-command");
  signal.throwIfAborted();
  const revision = await gitCommand(cwd, ["rev-parse", "HEAD"], signal);
  if (expected && revision !== expected) throw new Error(catalog.commitChangedDuringCheck);
  if (await gitCommand(cwd, ["status", "--porcelain", "--untracked-files=all"], signal))
    throw new Error(catalog.uncommittedDelivery);
  return revision;
}

async function runChecks(options: DeliveryVerification, revision: string) {
  const { cwd, signal, config, emit, progress } = options;
  const { catalog, translate } = cliTranslation("team-command");
  progress(catalog.checkProgress);
  const checks: TeamDelivery["checks"] = [];
  for (const check of config.checks) {
    const { name, command, args, repairHint } = check;
    if (/\.(cmd|bat)$/i.test(command)) throw new Error(catalog.checkCommandInvalid);
    emit?.({ kind: "check", text: translate("checkStarted", { name }) });
    const exitCode = await runTeamProcess(
      command,
      args,
      cwd,
      signal,
      config.shareExecution && emit ? (text) => emit({ kind: "output", text }) : undefined,
      { requireExitCode: true },
    );
    signal.throwIfAborted();
    emit?.({ kind: "check", text: translate("checkExit", { name, code: exitCode }) });
    await cleanRevision(options, revision);
    if (exitCode !== 0) return { failure: { name, exitCode, repairHint } };
    checks.push({ name, exitCode });
  }
  return { checks };
}

export async function verifyTeamDelivery(
  options: DeliveryVerification,
): Promise<Pick<TeamDelivery, "revision" | "checks">> {
  const { cwd, baseRevision, signal, repair, renewLease } = options;
  const { catalog, translate } = cliTranslation("team-command");
  const revision = await cleanRevision(options);
  if (revision === baseRevision) throw new Error(catalog.noNewCommit);
  await gitCommand(cwd, ["merge-base", "--is-ancestor", baseRevision, revision], signal);
  const first = await runChecks(options, revision);
  if (first.checks) return { revision, checks: first.checks };
  const { name, exitCode, repairHint } = first.failure;
  if (!repair || !repairHint || !renewLease) throw new Error(translate("checkFailed", { name }));

  // Do not feed process output or command arguments back into the model. Only the
  // local operator can opt a check in and supply its diagnostic hint.
  await assertDeliveryContainsNoCredentials(
    gitCommand,
    cwd,
    `${baseRevision}..${revision}`,
    signal,
  );
  await renewLease(catalog.repairProgress);
  await cleanRevision(options, revision);
  options.progress(catalog.repairProgress);
  await repair({ name, exitCode, hint: repairHint });
  const repaired = await cleanRevision(options);
  await gitCommand(cwd, ["merge-base", "--is-ancestor", revision, repaired], signal);
  if (!(await gitCommand(cwd, ["diff", "--name-only", revision, repaired], signal)))
    throw new Error(catalog.repairUnchanged);
  // Prior successes belong to the failed SHA. Only report a complete, fresh pass.
  const final = await runChecks(options, repaired);
  if (final.failure) throw new Error(translate("checkFailed", { name: final.failure.name }));
  return { revision: repaired, checks: final.checks };
}
