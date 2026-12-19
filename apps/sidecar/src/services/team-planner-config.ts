import { buildModel, completeTextResult, type ResolvedModel } from "@agentdesk/agent-core";
import {
  AppError,
  ErrorCode,
  TeamPlannerConfigInput,
  TeamPlannerConfigStatus,
  TeamPlannerTestResult,
  type ProviderApi,
} from "@agentdesk/shared";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { CommandModel } from "./team-command-planner";
import { isBlockedIpAddress } from "./team-openapi-fetch";
import { isIP } from "node:net";

const DEFAULT_CONFIG_ID = "default";

export interface TeamPlannerConfigRecord {
  id: string;
  api: ProviderApi;
  baseUrl: string;
  model: string;
  apiKey: string;
  updatedAt: string;
}

function maskKey(apiKey: string): string {
  const tail = apiKey.trim().slice(-4);
  return tail ? `****${tail}` : "****";
}

function assertPublicHttpsEndpoint(rawUrl: string): URL {
  const url = new URL(rawUrl);
  const host = url.hostname.toLowerCase();
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local")
  ) {
    throw new AppError(ErrorCode.BadRequest, "TEAM_PLANNER_URL_BLOCKED");
  }
  const bare = host.replace(/^\[|\]$/g, "");
  if (isIP(bare) && isBlockedIpAddress(bare)) {
    throw new AppError(ErrorCode.BadRequest, "TEAM_PLANNER_URL_BLOCKED");
  }
  return url;
}

function toResolvedModel(record: TeamPlannerConfigRecord, roomId: string): ResolvedModel {
  const provider = {
    id: roomId || DEFAULT_CONFIG_ID,
    name: "team-managed-planner",
    api: record.api,
    baseUrl: record.baseUrl,
  };
  return {
    model: buildModel(provider, record.model),
    apiKey: record.apiKey,
    providerId: provider.id,
    providerName: provider.name,
  };
}

/**
 * Manages write-only server-side public AI planner configuration.
 * API keys are stored server-side and never returned to browser clients.
 */
export class TeamPlannerConfigService {
  private memRecord: TeamPlannerConfigRecord | undefined;

  constructor(
    private readonly store?: AsyncDocumentRepository<TeamPlannerConfigRecord>,
    private readonly fileFallback?: CommandModel,
    private readonly complete: typeof completeTextResult = completeTextResult,
  ) {}

  private async readManaged(): Promise<TeamPlannerConfigRecord | undefined> {
    return this.store ? this.store.get(DEFAULT_CONFIG_ID) : this.memRecord;
  }

  async status(roomId?: string): Promise<TeamPlannerConfigStatus> {
    if (roomId && this.fileFallback) {
      const fileModel = await this.fileFallback(roomId).catch(() => undefined);
      if (fileModel) {
        return TeamPlannerConfigStatus.parse({
          configured: true,
          source: "file",
          model: fileModel.model.id,
          keyMask: maskKey(fileModel.apiKey),
        });
      }
    }
    const managed = await this.readManaged();
    if (!managed) return { configured: false };
    return TeamPlannerConfigStatus.parse({
      configured: true,
      source: "managed",
      api: managed.api,
      baseUrlHost: new URL(managed.baseUrl).host,
      model: managed.model,
      keyMask: maskKey(managed.apiKey),
      updatedAt: managed.updatedAt,
    });
  }

  async save(raw: unknown): Promise<TeamPlannerConfigStatus> {
    const input = TeamPlannerConfigInput.parse(raw);
    assertPublicHttpsEndpoint(input.baseUrl);
    const record: TeamPlannerConfigRecord = {
      id: DEFAULT_CONFIG_ID,
      api: input.api,
      baseUrl: input.baseUrl,
      model: input.model,
      apiKey: input.apiKey,
      updatedAt: new Date().toISOString(),
    };
    if (this.store) {
      await this.store.put(record);
    } else {
      this.memRecord = record;
    }
    return this.status();
  }

  async testConnection(raw: unknown, signal?: AbortSignal): Promise<TeamPlannerTestResult> {
    const input = TeamPlannerConfigInput.parse(raw);
    assertPublicHttpsEndpoint(input.baseUrl);
    const started = Date.now();
    const resolved = toResolvedModel(
      { ...input, id: DEFAULT_CONFIG_ID, updatedAt: "" },
      DEFAULT_CONFIG_ID,
    );
    const timeout = AbortSignal.timeout(12_000);
    const mergedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      await this.complete({
        models: [resolved],
        systemPrompt: "Reply with OK.",
        prompt: "ping",
        signal: mergedSignal,
        maxTokens: 16,
        maxRetries: 0,
      });
      return TeamPlannerTestResult.parse({
        ok: true,
        latencyMs: Math.max(1, Date.now() - started),
        model: input.model,
      });
    } catch {
      return TeamPlannerTestResult.parse({
        ok: false,
        latencyMs: Math.max(1, Date.now() - started),
        model: input.model,
        detail: "TEAM_PLANNER_PROBE_FAILED",
      });
    }
  }

  createCommandModel(): CommandModel {
    return async (roomId: string) => {
      if (this.fileFallback) {
        const fromFile = await this.fileFallback(roomId).catch(() => undefined);
        if (fromFile) return fromFile;
      }
      const managed = await this.readManaged();
      return managed ? toResolvedModel(managed, roomId) : undefined;
    };
  }
}
