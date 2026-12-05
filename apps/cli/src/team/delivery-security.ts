import { cliTranslation } from "../i18n/i18n.js";

type Git = (repository: string, args: string[], signal?: AbortSignal) => Promise<string>;

export async function assertDeliveryContainsNoCredentials(
  git: Git,
  repository: string,
  deliveryRange: string,
  signal: AbortSignal,
) {
  const { catalog } = cliTranslation("team-command");
  const historicalFiles = await git(
    repository,
    ["log", "--name-only", "--format=", deliveryRange],
    signal,
  );
  if (
    historicalFiles
      .split("\n")
      .some((path) =>
        /(^|\/)(\.env(\..*)?|auth\.json|credentials(\..*)?|id_rsa|id_ed25519)$/.test(path),
      )
  )
    throw new Error(catalog.credentialFileBlocked);

  // A later commit can remove a secret from the final diff while leaving it in history.
  const diff = await git(repository, ["log", "-p", "--format=", deliveryRange, "--"], signal);
  if (
    /(?:sk-[a-zA-Z0-9_-]{20,}|-----BEGIN (?:RSA |OPENSSH )?PRIVATE KEY-----|(?:api[_-]?key|access[_-]?token)\s*[=:]\s*["']?[a-zA-Z0-9_/-]{24,})/.test(
      diff,
    )
  )
    throw new Error(catalog.secretContentBlocked);
}
