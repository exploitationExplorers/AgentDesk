import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { TeamRepository } from "@agentdesk/shared";
import { cliTranslation } from "../i18n/i18n.js";

type Git = (repository: string, args: string[], signal?: AbortSignal) => Promise<string>;

export function repositoryFromOrigin(origin: string) {
  const { catalog } = cliTranslation("team-command");
  const https = TeamRepository.safeParse(origin);
  if (https.success) return https.data;
  const ssh =
    /^(?:git@([a-z\d.-]+):|ssh:\/\/git@([a-z\d.-]+)(?::22)?\/)([a-z\d._~-]+(?:\/[a-z\d._~-]+)+\/?$)/i.exec(
      origin,
    );
  const [, scpHost, sshHost, repositoryPath] = ssh ?? [];
  const host = scpHost ?? sshHost;
  if (
    host &&
    repositoryPath &&
    !repositoryPath.split("/").some((segment) => segment === "." || segment === "..")
  ) {
    const repository = TeamRepository.safeParse(`https://${host}/${repositoryPath}`);
    if (repository.success) return repository.data;
  }
  throw new Error(catalog.invalidRepositoryOrigin);
}

export async function readTeamCheckout(path: string, git: Git, signal: AbortSignal) {
  const { catalog } = cliTranslation("team-command");
  const repo = realpathSync(path);
  const root = realpathSync(await git(repo, ["rev-parse", "--show-toplevel"], signal));
  if (root !== repo) throw new Error(catalog.repositoryRootRequired);
  const origin = await git(repo, ["config", "--get", "remote.origin.url"], signal);
  return { repo, origin: repositoryFromOrigin(origin) };
}

export function gitCommand(repository: string, args: string[], signal?: AbortSignal) {
  const { catalog } = cliTranslation("team-command");
  return new Promise<string>((resolveResult, reject) =>
    execFile(
      "git",
      args,
      {
        cwd: repository,
        encoding: "utf8",
        windowsHide: true,
        signal,
        timeout: 120000,
        maxBuffer: 4 * 1024 * 1024,
      },
      (error, stdout) =>
        error ? reject(new Error(catalog.gitFailed)) : resolveResult(stdout.trim()),
    ),
  );
}
