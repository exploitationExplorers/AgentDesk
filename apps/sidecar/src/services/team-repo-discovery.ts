import type { completeTextResult } from "@agentdesk/agent-core";
import {
  AppError,
  ErrorCode,
  TeamDiscoveredRepository,
  TeamRepoDiscoveryInput,
  TeamRepoDiscoveryResult,
  TeamRevision,
  type TeamRepoProvider,
} from "@agentdesk/shared";
import { z } from "zod";
import type { CommandModel } from "./team-command-planner";
import {
  inferRepoRoleAndScore,
  rankRepositoriesWithModel,
  type RawRepoCandidate,
} from "./team-repo-ranking";

const MAX_DISCOVERED = 15;
const FETCH_TIMEOUT_MS = 10_000;

const GitHubRepoSchema = z.object({
  name: z.string().min(1),
  full_name: z.string().min(1),
  html_url: z.string().url(),
  clone_url: z.string().url().optional(),
  default_branch: z.string().min(1).default("main"),
  description: z.string().nullable().optional(),
  language: z.string().nullable().optional(),
  archived: z.boolean().optional(),
});

const GiteeRepoSchema = z.object({
  name: z.string().min(1),
  full_name: z.string().min(1),
  html_url: z.string().url(),
  default_branch: z.string().min(1).default("master"),
  description: z.string().nullable().optional(),
  language: z.string().nullable().optional(),
});

const CommitHeadList = z.array(z.object({ sha: TeamRevision })).min(1);

export interface RepoDiscoveryDeps {
  send?: typeof fetch;
  resolveModel?: CommandModel;
  complete?: typeof completeTextResult;
}

function parseProfileUrl(rawUrl: string): { provider: TeamRepoProvider; owner: string } {
  const url = new URL(rawUrl);
  const provider: TeamRepoProvider = url.host === "gitee.com" ? "gitee" : "github";
  const owner = url.pathname.split("/").filter(Boolean)[0];
  if (!owner || !/^[a-z0-9._-]+$/i.test(owner)) {
    throw new AppError(ErrorCode.BadRequest, "TEAM_REPO_PROFILE_INVALID");
  }
  return { provider, owner };
}

async function fetchJson(
  url: string,
  headers: Record<string, string>,
  send: typeof fetch,
  signal?: AbortSignal,
): Promise<{ status: number; data: unknown }> {
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const res = await send(url, {
    method: "GET",
    headers,
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!res.ok) return { status: res.status, data: undefined };
  return { status: res.status, data: (await res.json()) as unknown };
}

function normalizeGitUrl(raw: string): string {
  const clean = raw.replace(/\/+$/, "");
  return clean.endsWith(".git") ? clean : `${clean}.git`;
}

async function listProviderRepos(
  provider: TeamRepoProvider,
  owner: string,
  accessToken: string | undefined,
  send: typeof fetch,
  signal?: AbortSignal,
): Promise<RawRepoCandidate[]> {
  if (provider === "github") {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "User-Agent": "AgentDesk-Team",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    };
    const orgRes = await fetchJson(
      `https://api.github.com/orgs/${encodeURIComponent(owner)}/repos?per_page=25&sort=updated`,
      headers,
      send,
      signal,
    );
    const res =
      orgRes.status === 200
        ? orgRes
        : await fetchJson(
            `https://api.github.com/users/${encodeURIComponent(owner)}/repos?per_page=25&sort=updated`,
            headers,
            send,
            signal,
          );
    if (res.status !== 200 || !Array.isArray(res.data)) {
      throw new AppError(ErrorCode.IntegrationFailed, "TEAM_REPO_DISCOVERY_FAILED");
    }
    return res.data
      .flatMap((item) => {
        const parsed = GitHubRepoSchema.safeParse(item);
        return parsed.success && !parsed.data.archived ? [parsed.data] : [];
      })
      .slice(0, MAX_DISCOVERED)
      .map((data) => ({
        name: data.name,
        fullName: data.full_name,
        repository: normalizeGitUrl(data.clone_url ?? data.html_url),
        defaultBranch: data.default_branch,
        description: (data.description ?? "").slice(0, 500),
        language: (data.language ?? "Unknown").slice(0, 80),
        archived: Boolean(data.archived),
      }));
  }

  const queryToken = accessToken ? `&access_token=${encodeURIComponent(accessToken)}` : "";
  const headers = { Accept: "application/json", "User-Agent": "AgentDesk-Team" };
  const orgRes = await fetchJson(
    `https://gitee.com/api/v5/orgs/${encodeURIComponent(owner)}/repos?per_page=25&sort=updated${queryToken}`,
    headers,
    send,
    signal,
  );
  const res =
    orgRes.status === 200
      ? orgRes
      : await fetchJson(
          `https://gitee.com/api/v5/users/${encodeURIComponent(owner)}/repos?per_page=25&sort=updated${queryToken}`,
          headers,
          send,
          signal,
        );
  if (res.status !== 200 || !Array.isArray(res.data)) {
    throw new AppError(ErrorCode.IntegrationFailed, "TEAM_REPO_DISCOVERY_FAILED");
  }
  return res.data
    .flatMap((item) => {
      const parsed = GiteeRepoSchema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    })
    .slice(0, MAX_DISCOVERED)
    .map((data) => ({
      name: data.name,
      fullName: data.full_name,
      repository: normalizeGitUrl(data.html_url),
      defaultBranch: data.default_branch,
      description: (data.description ?? "").slice(0, 500),
      language: (data.language ?? "Unknown").slice(0, 80),
      archived: false,
    }));
}

async function resolveHeadSha(
  provider: TeamRepoProvider,
  fullName: string,
  accessToken: string | undefined,
  send: typeof fetch,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const [owner, repo] = fullName.split("/");
  if (!owner || !repo) return undefined;
  try {
    if (provider === "github") {
      const res = await fetchJson(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits?per_page=1`,
        {
          Accept: "application/vnd.github+json",
          "User-Agent": "AgentDesk-Team",
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        send,
        signal,
      );
      return res.status === 200 ? CommitHeadList.parse(res.data)[0]?.sha : undefined;
    }
    const tokenPart = accessToken ? `&access_token=${encodeURIComponent(accessToken)}` : "";
    const res = await fetchJson(
      `https://gitee.com/api/v5/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits?per_page=1${tokenPart}`,
      { Accept: "application/json", "User-Agent": "AgentDesk-Team" },
      send,
      signal,
    );
    return res.status === 200 ? CommitHeadList.parse(res.data)[0]?.sha : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Discovers repositories from a GitHub or Gitee user/organization profile,
 * resolves each default branch HEAD SHA, and ranks relevance against project goals.
 */
export async function discoverTeamRepositories(
  rawInput: unknown,
  deps: RepoDiscoveryDeps = {},
  signal?: AbortSignal,
): Promise<TeamRepoDiscoveryResult> {
  const input = TeamRepoDiscoveryInput.parse(rawInput);
  const send = deps.send ?? fetch;
  const { provider, owner } = parseProfileUrl(input.profileUrl);
  const rawRepos = await listProviderRepos(provider, owner, input.accessToken, send, signal);

  const resolvedEntries = await Promise.all(
    rawRepos.map(async (repo) => {
      const sha = await resolveHeadSha(provider, repo.fullName, input.accessToken, send, signal);
      if (!sha) return undefined;
      const heuristic = inferRepoRoleAndScore(
        repo,
        input.projectName ?? "",
        input.projectGoal ?? "",
      );
      return TeamDiscoveredRepository.parse({
        name: repo.name,
        fullName: repo.fullName,
        repository: repo.repository,
        baseRevision: sha,
        defaultBranch: repo.defaultBranch,
        description: repo.description,
        language: repo.language,
        suggestedRole: heuristic.suggestedRole,
        score: heuristic.score,
        reason: heuristic.reason,
        recommended: heuristic.score >= 60,
      });
    }),
  );

  const valid = resolvedEntries.filter((item): item is TeamDiscoveredRepository => Boolean(item));
  const ranked = await rankRepositoriesWithModel(
    valid,
    { projectName: input.projectName ?? "", projectGoal: input.projectGoal ?? "" },
    deps,
  );
  const items = [...ranked.items].sort((a, b) => b.score - a.score);
  return TeamRepoDiscoveryResult.parse({ provider, owner, aiRanked: ranked.aiRanked, items });
}
