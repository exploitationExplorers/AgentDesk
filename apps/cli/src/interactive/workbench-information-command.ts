import type {
  AgentName,
  Approval,
  HealthInfo,
  Memory,
  MemoryIndex,
  ModelSelection,
  Provider,
  Task,
} from "@agentdesk/shared";
import { cliTranslation } from "../i18n/i18n.js";

type ResourceCommand = "tools" | "skills" | "tasks" | "memory";
type InformationCommand = ResourceCommand | "status" | "permissions" | "doctor";

interface InformationCommandOptions {
  agent: AgentName;
  conversationId: string | null;
  cwd: string;
  modelLabel: string;
  selection: ModelSelection | undefined;
  version: string;
  get<T>(path: string): Promise<T>;
  show(title: string, lines: string[]): void;
}

export async function executeInformationCommand(
  command: InformationCommand,
  args: string,
  {
    agent,
    conversationId,
    cwd,
    modelLabel,
    selection,
    version,
    get,
    show,
  }: InformationCommandOptions,
): Promise<void> {
  const { catalog, translate } = cliTranslation("workbench-command-messages");
  const healthStatus = (health: HealthInfo) => (health.ok ? catalog.healthy : catalog.unhealthy);
  const providerStatus = (provider: Provider) => {
    if (!provider.enabled) return catalog.providerDisabled;
    return provider.hasKey ? catalog.providerEnabled : catalog.providerMissingKey;
  };
  switch (command) {
    case "status": {
      const health = await get<HealthInfo>("/health");
      show(catalog.statusTitle, [
        translate("serviceVersions", { version, serviceVersion: health.version }),
        translate("conversationLabel", { id: conversationId ?? catalog.newConversation }),
        translate("agentLabel", { agent }),
        translate(selection ? "sessionModel" : "defaultModel", { model: modelLabel }),
        translate("workingDirectory", { path: cwd }),
        translate("serviceStatus", { status: healthStatus(health) }),
        translate("providerCount", { count: health.providers }),
        translate("dataDirectory", { path: health.dataDir }),
      ]);
      break;
    }
    case "permissions": {
      const [approvals, tools] = await Promise.all([
        get<Approval[]>("/approvals?status=pending"),
        get<{ name: string; risk: string }[]>("/tools"),
      ]);
      show(catalog.permissionsTitle, [
        catalog.permissionPolicy,
        catalog.approvalKeys,
        translate("pendingApprovals", { count: approvals.length }),
        ...approvals.map((item) => `${item.id} · ${item.title}`),
        ...tools.map((tool) => `${tool.name} · ${tool.risk}`),
      ]);
      break;
    }
    case "tools": {
      const tools = await get<{ name: string; description: string; risk: string }[]>("/tools");
      show(
        catalog.toolsTitle,
        tools
          .filter((item) =>
            `${item.name} ${item.description}`.toLowerCase().includes(args.toLowerCase()),
          )
          .map((item) => `${item.name} [${item.risk}] ${item.description}`),
      );
      break;
    }
    case "skills": {
      const skills = await get<{ name: string; description: string }[]>("/skills");
      show(
        catalog.skillsTitle,
        skills
          .filter((item) =>
            `${item.name} ${item.description}`.toLowerCase().includes(args.toLowerCase()),
          )
          .map((item) => `${item.name} — ${item.description}`),
      );
      break;
    }
    case "tasks": {
      const tasks = await get<Task[]>(`/tasks${args ? `?status=${encodeURIComponent(args)}` : ""}`);
      show(
        catalog.tasksTitle,
        tasks.map((task) => `${task.id} [${task.status}] ${task.title}`),
      );
      break;
    }
    case "memory":
      await showMemory(args, get, show);
      break;
    case "doctor": {
      const [health, providers] = await Promise.all([
        get<HealthInfo>("/health"),
        get<Provider[]>("/providers"),
      ]);
      show(catalog.doctorTitle, [
        translate("nodeVersion", { version: process.version }),
        translate("serviceConnection", { status: healthStatus(health) }),
        translate("secretStorage", { backend: health.secretBackend }),
        translate("providerEnabledCount", {
          count: providers.filter((provider) => provider.enabled && provider.hasKey).length,
        }),
        ...providers.map((provider) =>
          translate("providerState", { provider: provider.name, status: providerStatus(provider) }),
        ),
        catalog.doctorHint,
      ]);
      break;
    }
  }
}

async function showMemory(
  args: string,
  get: InformationCommandOptions["get"],
  show: InformationCommandOptions["show"],
): Promise<void> {
  const { catalog } = cliTranslation("workbench-command-messages");
  const indexArgs = /^index(?:\s+(.+))?$/.exec(args);
  if (indexArgs) {
    const workspace = indexArgs[1]?.replace(/^(["'])(.*)\1$/, "$2");
    const query = workspace ? `?workspace=${encodeURIComponent(workspace)}` : "";
    const index = await get<MemoryIndex>(`/memories/index${query}`);
    show("MEMORY.md", [
      ...(index.count ? index.markdown.trimEnd().split("\n").slice(2) : [catalog.memoryEmpty]),
      ...(index.truncated ? [catalog.memoryTruncated] : []),
    ]);
    return;
  }
  const memories = await get<Memory[]>("/memories");
  show(
    catalog.memoryTitle,
    memories
      .filter((item) => item.text.toLowerCase().includes(args.toLowerCase()))
      .map((item) => `[${item.kind}] ${item.text}`),
  );
}
