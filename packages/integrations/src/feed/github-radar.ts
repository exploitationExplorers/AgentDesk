import { z } from "zod";
import { AppError, ErrorCode, RadarCommit, RadarRepo, RadarWeekly } from "@agentdesk/shared";
import { FEED_USER_AGENT } from "./types";

const PublicRepo = z.object({
  full_name: RadarRepo,
  private: z.literal(false),
  visibility: z.literal("public"),
});
const SearchResponse = z.object({
  incomplete_results: z.literal(false),
  items: z
    .array(
      PublicRepo.extend({
        stargazers_count: z.int().nonnegative(),
        description: z.string().nullable(),
        language: z.string().nullable(),
      }),
    )
    .max(20),
});
const CommitResponse = z
  .array(
    z.object({
      sha: RadarCommit.shape.sha,
      commit: z.object({
        message: z.string(),
        committer: z.object({ date: RadarCommit.shape.date }),
      }),
    }),
  )
  .max(12);

const unavailable = () =>
  new AppError(ErrorCode.IntegrationFailed, "GitHub public API unavailable");
const missing = () => new AppError(ErrorCode.NotFound, "Public repository unavailable");

// Accept only bounded, anonymous responses. Never follow API redirects or upstream links.
export function weeklyHtml(signal: AbortSignal) {
  return github("/trending?since=weekly", z.string(), signal);
}

async function github<T extends z.ZodType>(
  path: string,
  schema: T,
  signal: AbortSignal,
): Promise<z.output<T>> {
  try {
    const html = path === "/trending?since=weekly";
    const response = await fetch((html ? "https://github.com" : "https://api.github.com") + path, {
      headers: {
        "User-Agent": FEED_USER_AGENT,
        Accept: html ? "text/html" : "application/vnd.github+json",
      },
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404) throw missing();
      if (response.status === 403 || response.status === 429)
        throw new AppError(ErrorCode.RateLimited, "GitHub API limit reached");
      throw unavailable();
    }
    const reader = response.body?.getReader();
    if (!reader) throw unavailable();
    const decoder = new TextDecoder();
    let body = "";
    let size = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 1_000_000) {
        await reader.cancel();
        throw unavailable();
      }
      body += decoder.decode(part.value, { stream: true });
    }
    body += decoder.decode();
    return schema.parse(html ? body : JSON.parse(body));
  } catch (error) {
    signal.throwIfAborted();
    throw error instanceof AppError ? error : unavailable();
  }
}

function plain(text: string, limit: number) {
  return text
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .trim()
    .slice(0, limit);
}

export async function fetchGithubWeekly(now: Date, signal: AbortSignal): Promise<RadarWeekly> {
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString().slice(0, 19) + "Z";
  const query = new URLSearchParams({
    q: `is:public archived:false fork:false created:>=${since}`,
    sort: "stars",
    order: "desc",
    per_page: "20",
  });
  const result = await github(`/search/repositories?${query}`, SearchResponse, signal);
  return RadarWeekly.parse({
    asOf: now.toISOString(),
    items: result.items.map((item) => ({
      repo: item.full_name,
      stars: item.stargazers_count,
      description: plain(item.description ?? "", 280),
      language: item.language && plain(item.language, 80),
    })),
  });
}

export async function verifyGithubRepo(repo: string, signal: AbortSignal): Promise<string> {
  const result = await github(`/repos/${RadarRepo.parse(repo)}`, PublicRepo, signal);
  if (result.full_name.toLowerCase() !== repo.toLowerCase()) throw missing();
  return result.full_name;
}

export async function fetchGithubUpdates(
  repo: string,
  now: Date,
  signal: AbortSignal,
): Promise<RadarCommit[]> {
  const query = new URLSearchParams({
    since: new Date(now.getTime() - 86_400_000).toISOString(),
    until: now.toISOString(),
    per_page: "12",
  });
  const commits = await github(
    `/repos/${RadarRepo.parse(repo)}/commits?${query}`,
    CommitResponse,
    signal,
  );
  return commits.map(({ sha, commit }) => ({
    sha,
    date: commit.committer.date,
    title: plain(commit.message.split("\n", 1)[0] ?? "", 200),
  }));
}
