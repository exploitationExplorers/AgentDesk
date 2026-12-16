import { readFileSync, statSync } from "node:fs";
import { buildModel } from "@agentdesk/agent-core";
import { ProviderApi } from "@agentdesk/shared";
import { z } from "zod";
import type { CommandModel } from "./team-command-planner";

const configuration = z.array(
  z.strictObject({
    roomId: z.uuid(),
    api: ProviderApi,
    model: z.string().trim().min(1).max(200),
    baseUrl: z.url({ protocol: /^https$/ }).refine((value) => {
      const url = new URL(value);
      return !url.username && !url.password && !url.search && !url.hash;
    }),
    apiKey: z.string().trim().min(1).max(4096),
  }),
);

// Hosted rooms explicitly opt in. They cannot use a desktop user's personal providers.
export function loadTeamCommandModel(file: string | undefined): CommandModel | undefined {
  if (!file) return;
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 65536 || (process.platform !== "win32" && stat.mode & 0o077))
      throw new Error();
    const entries = configuration.parse(JSON.parse(readFileSync(file, "utf8")));
    if (new Set(entries.map((entry) => entry.roomId)).size !== entries.length) throw new Error();
    return async (roomId) => {
      const config = entries.find((entry) => entry.roomId === roomId);
      if (!config) return;
      const provider = {
        id: roomId,
        name: "team-planner",
        api: config.api,
        baseUrl: config.baseUrl,
      };
      return {
        model: buildModel(provider, config.model),
        apiKey: config.apiKey,
        providerId: roomId,
        providerName: provider.name,
      };
    };
  } catch {
    throw new Error("Invalid private team planner configuration");
  }
}
