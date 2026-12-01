import { realpathSync } from "node:fs";
import { readdir, realpath, stat } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { AppError, ErrorCode, type RemoteScope } from "@agentdesk/shared";
import type { ProjectService } from "../projects";

function isBelowRoot(root: string, workspace: string): boolean {
  const path = relative(root, workspace);
  return (
    path !== "" &&
    path !== ".." &&
    !path.startsWith(`..${sep}`) &&
    resolve(root, path) === workspace
  );
}

function assertBelowRoot(root: string, workspace: string): void {
  if (!isBelowRoot(root, workspace))
    throw new AppError(ErrorCode.Forbidden, "Workspace is outside the configured root");
}

/** Resolves cloud and locally confirmed office workspaces using canonical paths. */
export class RemoteWorkspaces {
  constructor(
    private readonly hostId: string,
    private readonly root: string,
    private readonly projects: Pick<ProjectService, "get" | "add">,
    private readonly officeProjects?: Readonly<Record<string, string>>,
  ) {}

  async resolve(scope: RemoteScope): Promise<string> {
    if (scope.hostId !== this.hostId || scope.workspaceId !== scope.projectId)
      throw new AppError(ErrorCode.Forbidden, "Workspace scope does not match the cloud project");
    const project = await this.projects.get(scope.projectId);
    const workspace = await realpath(project.path);
    if (this.checkOfficeWorkspace(scope.projectId, workspace)) return workspace;
    assertBelowRoot(await realpath(this.root), workspace);
    if (!(await stat(workspace)).isDirectory())
      throw new AppError(ErrorCode.NotFound, "Workspace is unavailable");
    return workspace;
  }

  async resolveForActiveRun(projectId: string): Promise<string> {
    const project = await this.projects.get(projectId);
    const workspace = realpathSync(project.path);
    if (!this.checkOfficeWorkspace(projectId, workspace))
      assertBelowRoot(realpathSync(this.root), workspace);
    return workspace;
  }

  async registerConfigured(): Promise<void> {
    if (this.officeProjects) return;
    const root = await realpath(this.root);
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const candidate = await realpath(resolve(root, entry.name));
      if (!isBelowRoot(root, candidate)) continue;
      try {
        const gitStat = await stat(resolve(candidate, ".git"));
        if (!gitStat.isDirectory() && !gitStat.isFile()) continue;
      } catch {
        continue;
      }
      await this.projects.add(candidate);
    }
  }

  private checkOfficeWorkspace(projectId: string, workspace: string): boolean {
    if (!this.officeProjects) return false;
    if (this.officeProjects[projectId] !== workspace)
      throw new AppError(
        ErrorCode.Forbidden,
        "Project is not in the locally confirmed device allowlist",
      );
    return true;
  }
}
