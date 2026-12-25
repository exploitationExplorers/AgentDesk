export function resolveAutoloopTargets(
  options?: { targets?: string[] },
  platform?: NodeJS.Platform,
  arch?: string,
): string[];

export function copyAutoloopRuntime(
  targetDirectory: string,
  options?: { nodePath?: string; targets?: string[] },
): Promise<{
  schemaVersion: number;
  upstreamCommit: string;
  nodeVersion: string;
  sqliteVersion: string;
  modules: string;
  platform: string;
  arch: string;
  targets: string[];
  files: Record<string, string>;
}>;
