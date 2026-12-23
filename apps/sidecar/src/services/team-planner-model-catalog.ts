import { AppError, ErrorCode, TeamPlannerModelLimit } from "@agentdesk/shared";
import { z } from "zod";
import { fetchPublicSource } from "./public-fetch";

const providerCatalog = z.object({ data: z.array(z.unknown()) });
const providerModel = z.object({ id: z.string().trim().min(1).max(200) });

export async function fetchTeamPlannerModels(
  baseUrl: URL,
  apiKey: string,
  signal?: AbortSignal,
  request = fetchPublicSource,
): Promise<string[]> {
  const endpoint = new URL(baseUrl);
  endpoint.pathname = `${baseUrl.pathname.replace(/\/+$/, "")}/models`;
  try {
    const response = await request(endpoint.href, {
      headers: { Accept: "application/json", Authorization: `Bearer ${apiKey}` },
      maxRedirects: 0,
      timeoutMs: 8_000,
      maxBytes: 1024 * 1024,
      signal,
    });
    if (response.status === 401 || response.status === 403) {
      throw new AppError(ErrorCode.IntegrationFailed, "TEAM_PLANNER_MODELS_AUTH_FAILED");
    }
    if (response.status !== 200) throw new Error("Model catalog unavailable");
    const { data } = providerCatalog.parse(JSON.parse(response.text));
    const models = new Set<string>();
    for (const row of data) {
      const model = providerModel.safeParse(row);
      if (model.success) models.add(model.data.id);
      if (models.size === TeamPlannerModelLimit) break;
    }
    return [...models].sort();
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof AppError && error.message === "TEAM_PLANNER_MODELS_AUTH_FAILED") {
      throw error;
    }
    // Upstream errors may include credentials or internal details.
    throw new AppError(ErrorCode.IntegrationFailed, "TEAM_PLANNER_MODELS_UNAVAILABLE");
  }
}
