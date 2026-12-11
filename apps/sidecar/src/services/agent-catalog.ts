import fs from "node:fs";
import path from "node:path";
import {
  AGENT_BASE_CATALOG,
  type AgentBaseDetected,
  type AgentCatalogResponse,
} from "@agentdesk/shared";

const CACHE_TTL_MS = 60_000;

function findBinaryInPath(bins: readonly string[]): string | undefined {
  const pathEnv = process.env.PATH ?? "";
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const exts = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];
  for (const dir of dirs) {
    for (const bin of bins) {
      for (const ext of exts) {
        const candidate = path.join(dir, `${bin}${ext}`);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  return undefined;
}

export class AgentCatalogService {
  private cached: { expiresAt: number; data: AgentCatalogResponse } | null = null;

  scan(force = false): AgentCatalogResponse {
    const now = Date.now();
    if (!force && this.cached && now < this.cached.expiresAt) {
      return this.cached.data;
    }

    const agents: AgentBaseDetected[] = AGENT_BASE_CATALOG.map((item) => {
      const binaryPath = findBinaryInPath(item.bins);
      return {
        id: item.id,
        name: item.name,
        vendor: item.vendor,
        installed: Boolean(binaryPath),
        ...(binaryPath ? { binaryPath } : {}),
        permissionModes: [...item.permissionModes],
        supportsHandoff: item.supportsHandoff,
        supportsDelegate: item.supportsDelegate,
        brandColor: item.brandColor,
      };
    });

    const data: AgentCatalogResponse = {
      agents,
      installedCount: agents.filter((a) => a.installed).length,
      totalCount: agents.length,
      scannedAt: new Date(now).toISOString(),
    };
    this.cached = { expiresAt: now + CACHE_TTL_MS, data };
    return data;
  }
}
