import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import {
  PrimaryTeamRepositoryId,
  teamRepositories,
  teamRepositoryKey,
  type TeamClaim,
  type TeamDelivery,
  type TeamTaskKnowledge,
} from "@agentdesk/shared";
import { watchTaskTranscript, type ExecutionSink } from "./execution.js";
import type { ReadTaskMemory } from "./task-memory.js";
import { memoryMcpArguments, startTaskMemoryMcp } from "./task-memory-mcp.js";
import { runGeminiTaskSession } from "./gemini-task-session.js";
import { runTeamProcess } from "./runner-process.js";
import { cliTranslation } from "../i18n/i18n.js";
import { agentPrompt, approvalSummary, deliveryConfirmation } from "./runner-prompts.js";
import { assertDeliveryContainsNoCredentials } from "./delivery-security.js";
import { gitCommand as git, readTeamCheckout } from "./checkout.js";

export { runTeamProcess };

export const LocalTeamRunner = z.strictObject({
  executor: z.enum(["codex", "claude", "gemini", "cursor", "custom"]),
  command: z.string().min(1).optional(),
  args: z.array(z.string()).max(40).default([]),
  shareExecution: z.boolean().default(false),
  taskMemoryMcp: z.boolean().optional(),
  checks: z
    .array(
      z.strictObject({
        name: z.string().min(1).max(160),
        command: z.string().min(1),
        args: z.array(z.string()).max(40),
      }),
    )
    .min(1)
    .max(20),
});
export type LocalTeamRunner = z.infer<typeof LocalTeamRunner>;
type Confirm = (message: string) => Promise<boolean>;
export function localTeamConfig(path: string): LocalTeamRunner {
  return LocalTeamRunner.parse(JSON.parse(readFileSync(realpathSync(path), "utf8")));
}
function defaultExecutorBinary(executor: LocalTeamRunner["executor"]) {
  if (executor === "claude") return "claude";
  if (executor === "gemini") return "gemini";
  if (executor === "cursor") return "cursor-agent";
  return "codex";
}

function agentBinary(config: LocalTeamRunner): { command: string; args: string[] } {
  const { catalog } = cliTranslation("team-command");
  let command = config.command ?? defaultExecutorBinary(config.executor);
  if (process.platform === "win32" && !config.command) {
    const candidates = execFileSync("where.exe", [command], { encoding: "utf8", windowsHide: true })
      .trim()
      .split(/\r?\n/);
    const native = candidates.find((path) => path.endsWith(".exe"));
    const packageScript =
      config.executor === "codex"
        ? "@openai/codex/bin/codex.js"
        : "@anthropic-ai/claude-code/cli.js";
    const script = candidates
      .map((path) => join(dirname(path), "node_modules", packageScript))
      .find(existsSync);
    if (native) command = native;
    else if (script) return { command: process.execPath, args: [script, ...config.args] };
    else throw new Error(catalog.agentNotFound);
  }
  if (/\.(cmd|bat)$/i.test(command)) throw new Error(catalog.agentCommandInvalid);
  return /\.[cm]?js$/i.test(command)
    ? { command: process.execPath, args: [command, ...config.args] }
    : { command, args: config.args };
}
export async function executeTeamTask(options: {
  claim: TeamClaim;
  repo: string;
  config: LocalTeamRunner;
  signal: AbortSignal;
  confirm: Confirm;
  progress: (value: string) => void;
  summarize: () => Promise<string>;
  discussion?: Array<{ author: string; kind: string; content: string }>;
  execution?: ExecutionSink;
  readMemory?: ReadTaskMemory;
  readKnowledge?: () => Promise<TeamTaskKnowledge | null>;
}): Promise<TeamDelivery> {
  const { claim, config, signal, confirm, progress } = options;
  const { catalog, translate } = cliTranslation("team-command");
  const { repo, origin } = await readTeamCheckout(options.repo, git, signal);
  const repositoryId = claim.task.repositoryId ?? PrimaryTeamRepositoryId;
  const repository = teamRepositories(claim.room).find((binding) => binding.id === repositoryId);
  if (!repository || teamRepositoryKey(origin) !== teamRepositoryKey(repository.repository))
    throw new Error(catalog.repositoryMismatch);
  const checkoutDependencies = claim.dependencies.filter(
    (task) => (task.repositoryId ?? PrimaryTeamRepositoryId) === repositoryId,
  );
  if (claim.task.kind === "integrate" && checkoutDependencies.length !== claim.dependencies.length)
    throw new Error(catalog.crossRepositoryIntegration);
  if (claim.dependencies.some((task) => task.status !== "approved" || !task.delivery))
    throw new Error(catalog.dependenciesNotApproved);
  const memoryExecutor =
    config.taskMemoryMcp !== false &&
    options.readMemory &&
    claim.task.kind === "develop" &&
    process.platform !== "win32" &&
    (config.executor === "codex" ||
      config.executor === "claude" ||
      (config.executor === "gemini" && config.taskMemoryMcp === true))
      ? config.executor
      : undefined;
  if (await git(repo, ["status", "--porcelain"], signal)) throw new Error(catalog.repositoryDirty);
  if (
    !(await confirm(
      approvalSummary({
        project: claim.room.name,
        repository: repository.repository,
        title: claim.task.title,
        instructions: claim.task.instructions,
        acceptance: claim.task.acceptance,
        review: claim.task.review,
        executor: config.executor,
        checkCount: config.checks.length,
        memory: !!memoryExecutor,
        shareExecution: config.shareExecution,
      }),
    ))
  )
    throw new Error(catalog.approvalDenied);
  signal.throwIfAborted();
  const knowledge = claim.task.kind === "develop" ? await options.readKnowledge?.() : undefined;
  signal.throwIfAborted();
  const parent = join(dirname(repo), `.${repo.split(/[\\/]/).at(-1)}-team-worktrees`);
  mkdirSync(parent, { recursive: true });
  const cwd = resolve(parent, `${claim.task.id}-${claim.task.attempt}`);
  if (existsSync(cwd)) throw new Error(catalog.worktreeExists);
  progress(catalog.executionStart);
  // The remote and commands come from the inspected local checkout; room messages cannot provide executables or checks.
  await git(repo, ["fetch", "origin"], signal);
  await git(repo, ["cat-file", "-e", `${claim.task.baseRevision}^{commit}`], signal);
  await git(
    repo,
    ["worktree", "add", "-b", claim.task.branch, cwd, claim.task.baseRevision],
    signal,
  );
  console.info(translate("executionWorktree", { path: cwd }));
  const emit = options.execution;
  let previousFiles = "",
    filePoll: Promise<void> | undefined;
  const reportFiles = () =>
    (filePoll ??= (async () => {
      const changes =
        (await git(cwd, ["diff", "--name-status", claim.task.baseRevision, "HEAD"], signal)) +
        (await git(cwd, ["status", "--porcelain", "--untracked-files=all"], signal));
      if (changes.trim() && changes !== previousFiles) {
        previousFiles = changes;
        emit?.({ kind: "files", text: changes });
      }
    })()
      .catch(() => {
        /* Perform one final file check on normal exit without uploading local errors. */
      })
      .finally(() => {
        filePoll = undefined;
      }));
  for (const dependency of checkoutDependencies) {
    if (!dependency.delivery) throw new Error(catalog.dependenciesNotApproved);
    await git(
      repo,
      [
        "fetch",
        "origin",
        `refs/heads/${dependency.branch}:refs/remotes/origin/${dependency.branch}`,
      ],
      signal,
    );
    const tip = await git(repo, ["rev-parse", `refs/remotes/origin/${dependency.branch}`], signal);
    if (tip !== dependency.delivery.revision) throw new Error(catalog.dependencyBranchChanged);
    // Preserve approved commit identities; shared ancestors do not need a duplicate cherry-pick.
    await git(cwd, ["merge", "--no-edit", "--no-ff", dependency.delivery.revision], signal);
  }
  if (claim.task.kind === "develop") {
    progress(catalog.agentProgress);
    const binary = agentBinary(config);
    const externalDependencies = claim.dependencies
      .filter(
        (task) =>
          !task.operationsHandoff &&
          (task.repositoryId ?? PrimaryTeamRepositoryId) !== repositoryId,
      )
      .map((task) => ({
        title: task.title,
        revision: task.delivery?.revision,
        summary: memoryExecutor ? undefined : task.delivery?.summary,
      }));
    const prompt = agentPrompt({
      project: claim.room.name,
      title: claim.task.title,
      instructions: claim.task.instructions,
      acceptance: claim.task.acceptance,
      review: claim.task.review,
      dependencies: externalDependencies,
      discussion: options.discussion ?? [],
      knowledge: knowledge?.text,
      memory: !!memoryExecutor,
    });
    const memory =
      memoryExecutor && options.readMemory
        ? await startTaskMemoryMcp(options.readMemory, signal)
        : undefined;
    const mcpArgs =
      memory && memoryExecutor && memoryExecutor !== "gemini"
        ? memoryMcpArguments(memoryExecutor, memory)
        : [];
    const args = [...binary.args, ...mcpArgs];
    if (config.executor === "codex") args.push("--sandbox", "workspace-write");
    if (config.executor === "claude") args.push("--permission-mode", "default");
    args.push(prompt);
    const sharing = config.shareExecution && emit;
    const transcriptExecutor =
      config.executor === "codex" || config.executor === "claude" ? config.executor : undefined;
    const stopTranscript =
      sharing && transcriptExecutor
        ? watchTaskTranscript({
            executor: transcriptExecutor,
            cwd,
            emit,
          })
        : undefined;
    const filesTimer = sharing ? setInterval(() => void reportFiles(), 2000) : undefined;
    try {
      const exitCode =
        memory && memoryExecutor === "gemini"
          ? await runGeminiTaskSession({ ...binary, cwd, prompt, memory, signal, confirm })
          : await runTeamProcess(
              binary.command,
              args,
              cwd,
              signal,
              sharing && !transcriptExecutor ? (text) => emit({ kind: "output", text }) : undefined,
            );
      if (exitCode !== 0) throw new Error(catalog.agentFailed);
    } finally {
      clearInterval(filesTimer);
      await memory?.close();
      await filePoll;
      if (sharing) await reportFiles();
      await stopTranscript?.();
    }
  }
  signal.throwIfAborted();
  const revision = await git(cwd, ["rev-parse", "HEAD"], signal);
  if (await git(cwd, ["status", "--porcelain", "--untracked-files=all"], signal))
    throw new Error(catalog.uncommittedDelivery);
  if (revision === claim.task.baseRevision) throw new Error(catalog.noNewCommit);
  await git(cwd, ["merge-base", "--is-ancestor", claim.task.baseRevision, revision], signal);
  const deliveryRange = `${claim.task.baseRevision}..${revision}`;

  progress(catalog.checkProgress);
  const checks: TeamDelivery["checks"] = [];
  for (const check of config.checks) {
    emit?.({ kind: "check", text: translate("checkStarted", { name: check.name }) });
    if (/\.(cmd|bat)$/i.test(check.command)) throw new Error(catalog.checkCommandInvalid);
    const exitCode = await runTeamProcess(
      check.command,
      check.args,
      cwd,
      signal,
      config.shareExecution && emit ? (text) => emit({ kind: "output", text }) : undefined,
    );
    emit?.({ kind: "check", text: translate("checkExit", { name: check.name, code: exitCode }) });
    checks.push({ name: check.name, exitCode });
    if (exitCode !== 0) throw new Error(translate("checkFailed", { name: check.name }));
    if ((await git(cwd, ["rev-parse", "HEAD"], signal)) !== revision)
      throw new Error(catalog.commitChangedDuringCheck);
  }
  signal.throwIfAborted();
  if (await git(cwd, ["status", "--porcelain", "--untracked-files=all"], signal))
    throw new Error(catalog.uncommittedDelivery);
  const files = await git(cwd, ["diff", "--name-only", deliveryRange], signal);
  await assertDeliveryContainsNoCredentials(git, cwd, deliveryRange, signal);
  const summary = (await options.summarize()).trim();
  if (!summary) throw new Error(catalog.summaryRequired);
  if (
    !(await confirm(
      deliveryConfirmation({
        branch: claim.task.branch,
        revision,
        files,
        shareExecution: config.shareExecution,
      }),
    ))
  )
    throw new Error(catalog.deliveryDenied);
  signal.throwIfAborted();
  progress(catalog.pushProgress);
  // HEAD can move while the member is reviewing the delivery.
  await git(cwd, ["push", "origin", `${revision}:refs/heads/${claim.task.branch}`], signal);
  return { revision, summary, checks };
}
