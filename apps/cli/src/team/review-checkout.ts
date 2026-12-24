import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  teamExecutionText,
  teamRepositoryKey,
  type TeamDiffReviewContext,
} from "@agentdesk/shared";
import { cliTranslation } from "../i18n/i18n.js";
import { readTeamCheckout } from "./checkout.js";

const run = promisify(execFile);
const maxPatchBytes = 64 * 1024;
const sensitivePath =
  /(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.netrc|auth\.json|credentials(?:\..*)?|id_rsa|id_ed25519|[^/]*\.(?:pem|key|p12|pfx))$/i;

// Only compare existing commit objects. Do not fetch, check out files, or load Git diff drivers.
async function readGit(cwd: string, args: string[], signal?: AbortSignal) {
  const { catalog } = cliTranslation("team-command");
  try {
    const { stdout } = await run("git", ["--no-replace-objects", ...args], {
      cwd,
      signal,
      maxBuffer: maxPatchBytes,
      timeout: 15000,
      encoding: "buffer",
      env: {
        ...process.env,
        GIT_NO_LAZY_FETCH: "1",
        GIT_TERMINAL_PROMPT: "0",
        GIT_OPTIONAL_LOCKS: "0",
      },
    });
    const output = new TextDecoder("utf-8", { fatal: true }).decode(stdout);
    return args[0] === "diff" ? output : output.replace(/\n$/, "");
  } catch {
    signal?.throwIfAborted();
    throw new Error(catalog.diffReadFailed);
  }
}

export function safeReviewText(text: string, token: string) {
  return (
    !/[\p{Bidi_Control}\u007f-\u009f\r]/u.test(text) &&
    text
      .split("\n")
      .every((line) => line.length <= 4000 && teamExecutionText(line, [token]) === line.trim())
  );
}

export async function readReviewPatch(
  directory: string,
  context: TeamDiffReviewContext,
  token: string,
  signal: AbortSignal,
) {
  const { catalog } = cliTranslation("team-command");
  const { repo, origin } = await readTeamCheckout(directory, readGit, signal);
  if (teamRepositoryKey(origin) !== teamRepositoryKey(context.repository))
    throw new Error(catalog.repositoryMismatch);
  const range = [context.baseRevision, context.revision];
  for (const hash of range) {
    if ((await readGit(repo, ["rev-parse", "--verify", `${hash}^{commit}`], signal)) !== hash)
      throw new Error(catalog.diffReadFailed);
  }
  await readGit(repo, ["merge-base", "--is-ancestor", ...range], signal);
  const options = [
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-renames",
    "--no-color",
    "--ignore-submodules=none",
  ];
  const stats = await readGit(repo, [...options, "--numstat", "-z", ...range, "--"], signal);
  const entries = stats.split("\0").filter(Boolean);
  if (!entries.length || entries.length > 1000) throw new Error(catalog.diffReadFailed);
  for (const entry of entries) {
    const path = /^\d+\t\d+\t([^\r\n\t]+)$/.exec(entry)?.[1];
    if (!path || sensitivePath.test(path)) throw new Error(catalog.diffBlocked);
  }
  const patch = await readGit(repo, [...options, "--patch", "--unified=3", ...range, "--"], signal);
  if (
    !patch ||
    !safeReviewText(patch, token) ||
    /^(?:Binary files |GIT binary patch|[+-]Subproject commit )/m.test(patch)
  )
    throw new Error(catalog.diffBlocked);
  return { patch, files: entries.length };
}
