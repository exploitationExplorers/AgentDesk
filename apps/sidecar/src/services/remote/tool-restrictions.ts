import { AppError, ErrorCode, type RemoteTaskContext } from "@agentdesk/shared";
import { ToolRegistry, type RegisteredAgentTool } from "@agentdesk/agent-core";
import type { PermissionRuleService } from "../permission-rules";
import type { ProjectService } from "../projects";

const REMOTE_TOOL_NAMES = [
  "projects.status",
  "fs.read",
  "fs.write",
  "fs.patch",
  "fs.glob",
  "fs.search",
  "shell.run",
  "tasks.submit_plan",
] as const;

export interface ActiveRemoteRun {
  context: RemoteTaskContext;
  workspace: string;
}

export interface RemoteToolRestrictionOptions {
  projects: ProjectService;
  permissionRules: PermissionRuleService;
  assertActiveRun: () => Promise<ActiveRemoteRun>;
}

export function createRestrictedRegistry(
  source: ToolRegistry,
  options: RemoteToolRestrictionOptions,
): ToolRegistry {
  const target = new ToolRegistry();
  for (const name of REMOTE_TOOL_NAMES) {
    const tool = source.get(name);
    if (tool) target.register(restrictTool(tool, name, options));
  }
  return target;
}

function restrictTool(
  tool: RegisteredAgentTool,
  name: string,
  options: RemoteToolRestrictionOptions,
): RegisteredAgentTool {
  const requireProject = async (args: unknown) => {
    const { context, workspace } = await options.assertActiveRun();
    if (options.permissionRules.match(name, args)?.decision === "deny")
      throw new AppError(ErrorCode.Forbidden, "Tool is denied by the host permission policy");
    if (isRecord(args) && "project" in args) {
      const project = args.project;
      if (
        typeof project !== "string" ||
        (await options.projects.find(project)).id !== context.projectId
      )
        throw new AppError(ErrorCode.Forbidden, "Tool project does not match the task workspace");
    }
    if (isRecord(args)) {
      if (
        name === "shell.run" &&
        args.cwd !== undefined &&
        args.cwd !== workspace &&
        args.cwd !== context.projectId
      )
        throw new AppError(
          ErrorCode.Forbidden,
          "Shell directory does not match the task workspace",
        );
      if (
        name.startsWith("fs.") &&
        typeof args.path === "string" &&
        args.path.split(/[\\/]/).some((part) => part.toLowerCase() === ".git")
      )
        throw new AppError(
          ErrorCode.Forbidden,
          "Git metadata must be changed through repository operations",
        );
    }
    return { context, workspace };
  };

  const risk = name === "shell.run" ? "confirm" : tool.risk;
  return {
    ...tool,
    risk,
    riskFor: name === "shell.run" ? () => "confirm" : tool.riskFor,
    describeApproval: async (args) => {
      const { workspace } = await requireProject(args);
      const normalized =
        name === "shell.run" && isRecord(args) ? { ...args, cwd: workspace } : args;
      return tool.describeApproval
        ? tool.describeApproval(normalized)
        : { title: `Execute ${name}`, detail: JSON.stringify(normalized) };
    },
    execute: async (args, ctx) => {
      const { context, workspace } = await requireProject(args);
      let safeArgs = args;
      if (isRecord(args) && "project" in args) safeArgs = { ...args, project: context.projectId };
      if (name === "shell.run" && isRecord(safeArgs)) safeArgs = { ...safeArgs, cwd: workspace };
      return tool.execute(safeArgs, ctx);
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
