import { completeTextResult, createMaskStore, extractJson, maskText } from "@agentdesk/agent-core";
import type { TeamDiscoveredRepository } from "@agentdesk/shared";
import { z } from "zod";
import type { CommandModel } from "./team-command-planner";

export interface RawRepoCandidate {
  name: string;
  fullName: string;
  repository: string;
  defaultBranch: string;
  description: string;
  language: string;
  archived: boolean;
}

const AiRankSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      name: z.string().min(1).max(120),
      score: z.number().int().min(0).max(100),
      suggestedRole: z.string().trim().min(1).max(80),
      reason: z.string().trim().min(1).max(300),
    }),
  ),
});

export function inferRepoRoleAndScore(
  repo: RawRepoCandidate,
  projectName: string,
  projectGoal: string,
): { suggestedRole: string; score: number; reason: string } {
  const text = `${repo.name} ${repo.description}`.toLowerCase();
  const contextTokens = `${projectName} ${projectGoal}`
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fa5]+/)
    .filter((token) => token.length >= 2);
  let suggestedRole = "Service / Core";
  if (/admin|console|dashboard|cms|backoffice|manage/.test(text)) suggestedRole = "Web Admin";
  else if (/miniapp|miniprogram|wxapp|wechat|uniapp|mp-/.test(text)) suggestedRole = "MiniApp";
  else if (/h5|portal|landing|mall|storefront|web|frontend|ui/.test(text))
    suggestedRole = "Web / H5";
  else if (/ios|android|mobile|flutter|rn|app/.test(text)) suggestedRole = "Mobile App";
  else if (/api|server|backend|service|gateway|core/.test(text)) suggestedRole = "Backend API";

  const matched = contextTokens.filter((token) => text.includes(token));
  let score = 45 + Math.min(45, matched.length * 18);
  if (/admin|miniapp|h5|web|api|server|backend|app/.test(text)) score = Math.min(98, score + 12);
  if (/blog|notes|dotfiles|resume|demo|test-only/.test(text) && matched.length === 0) score = 15;
  const reason =
    matched.length > 0
      ? `Matched project terms (${matched.slice(0, 3).join(", ")}) · ${suggestedRole}`
      : `Detected ${suggestedRole} repository (${repo.language})`;
  return { suggestedRole, score, reason };
}

export async function rankRepositoriesWithModel(
  items: TeamDiscoveredRepository[],
  context: { projectName: string; projectGoal: string },
  options: { resolveModel?: CommandModel; complete?: typeof completeTextResult },
): Promise<{ items: TeamDiscoveredRepository[]; aiRanked: boolean }> {
  if (
    items.length === 0 ||
    !options.resolveModel ||
    (!context.projectName && !context.projectGoal)
  ) {
    return { items, aiRanked: false };
  }
  const model = await options.resolveModel("default").catch(() => undefined);
  if (!model) return { items, aiRanked: false };
  try {
    const complete = options.complete ?? completeTextResult;
    const prompt = maskText(
      JSON.stringify({
        projectName: context.projectName,
        projectGoal: context.projectGoal,
        repositories: items.map(({ name, description, language, suggestedRole }) => ({
          name,
          description,
          language,
          suggestedRole,
        })),
      }),
      createMaskStore(),
    );
    const response = await complete({
      models: [model],
      systemPrompt:
        'Rank repositories by relevance to the project. Return JSON {"items":[{"name":"...","score":0-100,"suggestedRole":"...","reason":"..."}]}.',
      prompt,
      signal: AbortSignal.timeout(12_000),
      maxTokens: 1024,
      maxRetries: 0,
    });
    if (response.stopReason !== "stop") return { items, aiRanked: false };
    const ranked = AiRankSchema.parse(extractJson(response.text));
    const byName = new Map(ranked.items.map((entry) => [entry.name, entry]));
    return {
      aiRanked: true,
      items: items.map((item) => {
        const match = byName.get(item.name);
        if (!match) return item;
        return {
          ...item,
          score: match.score,
          suggestedRole: match.suggestedRole,
          reason: match.reason,
          recommended: match.score >= 60,
        };
      }),
    };
  } catch {
    return { items, aiRanked: false };
  }
}
