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

function parseRepositoryTarget(rawUrl: string) {
  const url = new URL(rawUrl);
  const provider: TeamRepoProvider = url.host === "gitee.com" ? "gitee" : "github";
  const [owner, path] = url.pathname.split("/").filter(Boolean);
  if (!owner || !/^[a-z0-9._-]+$/i.test(owner)) {
    throw new AppError(ErrorCode.BadRequest, "TEAM_REPO_PROFILE_INVALID");
  }
  const repository = path?.replace(/\.git$/i, "");
  if (path && (!repository || repository === "." || repository === "..")) {
    throw new AppError(ErrorCode.BadRequest, "TEAM_REPO_PROFILE_INVALID");
  }
  return { provider, owner, repository };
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

function providerRequest(
  provider: TeamRepoProvider,
  accessToken: string | undefined,
  send: typeof fetch,
  signal?: AbortSignal,
) {
  const github = provider === "github";
  const origin = github ? "https://api.github.com" : "https://gitee.com/api/v5";
  return (path: string) => {
    const endpoint = new URL(origin + path);
    if (!github && accessToken) endpoint.searchParams.set("access_token", accessToken);
    return fetchJson(
      endpoint.href,
      {
        Accept: github ? "application/vnd.github+json" : "application/json",
        "User-Agent": "AgentDesk-Team",
        ...(github && accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      send,
      signal,
    );
  };
}

async function listOwnedRepos(
  request: ReturnType<typeof providerRequest>,
  owner: string,
): Promise<{ status: number; data: unknown }> {
  const suffix = `/${encodeURIComponent(owner)}/repos?per_page=25&sort=updated`;
  const organization = await request(`/orgs${suffix}`);
  return organization.status === 200 ? organization : request(`/users${suffix}`);
}

function listAccessibleRepos(
  request: ReturnType<typeof providerRequest>,
  provider: TeamRepoProvider,
) {
  const affiliations = ["owner", "collaborator", "organization_member"];
  if (provider === "gitee") affiliations.push("enterprise_member");
  return request(`/user/repos?per_page=100&sort=updated&affiliation=${affiliations.join(",")}`);
}

function parseCandidate(item: unknown, provider: TeamRepoProvider): RawRepoCandidate[] {
  const schema = provider === "github" ? GitHubRepoSchema : GiteeRepoSchema;
  const parsed = schema.safeParse(item);
  if (!parsed.success || ("archived" in parsed.data && parsed.data.archived)) return [];
  const data = parsed.data;
  const [owner, repo, ...rest] = data.full_name.split("/");
  if (
    !owner ||
    !repo ||
    rest.length ||
    [owner, repo].some((part) => !/^[\w.-]+$/.test(part) || part === "." || part === "..")
  )
    return [];
  return [
    {
      name: data.name.slice(0, 120),
      fullName: data.full_name,
      repository: `https://${provider}.com/${owner}/${repo}.git`,
      defaultBranch: data.default_branch.slice(0, 120),
      description: (data.description ?? "").slice(0, 500),
      language: (data.language ?? "Unknown").slice(0, 80),
      archived: false,
    },
  ];
}

async function resolveHeadSha(
  request: ReturnType<typeof providerRequest>,
  candidate: RawRepoCandidate,
  signal: AbortSignal | undefined,
): Promise<string | undefined> {
  try {
    const branch = encodeURIComponent(candidate.defaultBranch);
    const res = await request(`/repos/${candidate.fullName}/commits?per_page=1&sha=${branch}`);
    return res.status === 200 ? CommitHeadList.parse(res.data)[0]?.sha : undefined;
  } catch {
    signal?.throwIfAborted();
    return undefined;
  }
}

/**
 * Finds a specific repository or lists candidates from the requested account scope.
 * Each result includes the HEAD of its default branch.
 */
export async function discoverTeamRepositories(
  rawInput: unknown,
  deps: RepoDiscoveryDeps = {},
  signal?: AbortSignal,
): Promise<TeamRepoDiscoveryResult> {
  const input = TeamRepoDiscoveryInput.parse(rawInput);
  const { provider, owner, repository } = parseRepositoryTarget(input.profileUrl);
  const request = providerRequest(provider, input.accessToken, deps.send ?? fetch, signal);
  if (input.scope === "accessible" && !repository && !input.accessToken) {
    throw new AppError(ErrorCode.BadRequest, "TEAM_REPO_ACCESS_TOKEN_REQUIRED");
  }
  const lookupError = repository ? "TEAM_REPO_LOOKUP_UNAVAILABLE" : "TEAM_REPO_DISCOVERY_FAILED";
  const response = await (
    repository
      ? request(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`)
      : input.scope === "accessible"
        ? listAccessibleRepos(request, provider)
        : listOwnedRepos(request, owner)
  ).catch(() => {
    signal?.throwIfAborted();
    throw new AppError(ErrorCode.IntegrationFailed, lookupError);
  });
  if (response.status !== 200 || (!repository && !Array.isArray(response.data))) {
    throw new AppError(ErrorCode.IntegrationFailed, lookupError);
  }
  const rows: unknown[] = repository
    ? [response.data]
    : Array.isArray(response.data)
      ? response.data
      : [];
  const rankedCandidates = rows
    .flatMap((row) => parseCandidate(row, provider))
    .map((candidate) => ({
      candidate,
      heuristic: inferRepoRoleAndScore(candidate, input.projectName ?? "", input.projectGoal ?? ""),
    }));
  if (input.scope === "accessible")
    rankedCandidates.sort((a, b) => b.heuristic.score - a.heuristic.score);

  const resolvedEntries = await Promise.all(
    rankedCandidates.slice(0, MAX_DISCOVERED).map(async ({ candidate: repo, heuristic }) => {
      const sha = await resolveHeadSha(request, repo, signal);
      if (!sha) return undefined;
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
  if (repository && valid.length === 0)
    throw new AppError(ErrorCode.IntegrationFailed, lookupError);
  // Authenticated discovery can include private repository metadata.
  const ranked =
    input.accessToken || repository
      ? { items: valid, aiRanked: false }
      : await rankRepositoriesWithModel(
          valid,
          { projectName: input.projectName ?? "", projectGoal: input.projectGoal ?? "" },
          deps,
        );
  const items = [...ranked.items].sort((a, b) => b.score - a.score);
  return TeamRepoDiscoveryResult.parse({ provider, owner, aiRanked: ranked.aiRanked, items });
}
