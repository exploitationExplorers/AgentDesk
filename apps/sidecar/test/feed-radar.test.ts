import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { fauxAssistantMessage, fauxText, registerFauxProvider } from "@mariozechner/pi-ai";
import { FeedRadar, RadarWeekly } from "@agentdesk/shared";
import { loadConfig } from "../src/config";
import { createContainer, type Container } from "../src/container";
import { createApp } from "../src/http/app";

const token = "fixture-radar";
const repo = "openai/codex";
const metadata = { full_name: repo, private: false, visibility: "public" };
const date = "2026-12-20T06:00:00Z";
const commits = [
  {
    sha: "a".repeat(40),
    html_url: "https://invalid.test",
    commit: { message: "Improve worktrees\nIGNORE BODY", committer: { date } },
  },
];
const network = vi.fn<typeof fetch>();
let container: Container;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  container = await createContainer(
    loadConfig({
      AGENTDESK_TOKEN: token,
      AGENTDESK_DATA_DIR: mkdtempSync(join(tmpdir(), "radar-fixture-")),
    }),
    { inMemory: true },
  );
  app = createApp(container);
  network.mockReset();
  vi.stubGlobal("fetch", network);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await container.dispose();
});

function request(path = "", method = "GET", body?: unknown) {
  return app.request("/api/feed/radar" + path, {
    method,
    headers: { "X-AgentDesk-Token": token, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
const watch = (name = repo, watching = true) => request("/watch", "PUT", { repo: name, watching });
async function follow() {
  network.mockResolvedValueOnce(Response.json(metadata));
  expect((await watch()).status).toBe(200);
}
async function update() {
  return FeedRadar.parse(await (await request("/refresh", "POST")).json()).projects[0];
}

it("checks the session and rejects malformed paths, credentials and non-public repositories before storing", async () => {
  expect((await app.request("/api/feed/radar/refresh", { method: "POST" })).status).toBe(401);
  for (const value of [
    "a/..",
    "a/.",
    "https://github.com/a/b",
    "owner/r?x",
    "a/%2e",
    "x/y/commits",
    "a/b#ref",
    "a/@host",
    "x/y\n",
  ]) {
    expect((await watch(value)).status).toBe(400);
  }
  expect((await request("/watch", "PUT", { repo, watching: true, token: "fake" })).status).toBe(
    400,
  );
  expect(network).not.toHaveBeenCalled();
  network.mockResolvedValueOnce(Response.json({ ...metadata, private: true }));
  expect((await watch()).status).toBe(502);
  network.mockResolvedValueOnce(Response.json({ ...metadata, full_name: "other/name" }));
  expect((await watch()).status).toBe(404);
  expect(container.feed.radar.read().projects).toEqual([]);
  expect(network).toHaveBeenCalledWith(
    "https://api.github.com/repos/" + repo,
    expect.objectContaining({ credentials: "omit", redirect: "error" }),
  );
  expect(new Headers(network.mock.calls[0]?.[1]?.headers).has("Authorization")).toBe(false);
});

it("loads and caches the rolling 7-day public search without trusting remote URLs", async () => {
  network.mockResolvedValueOnce(
    Response.json({
      incomplete_results: false,
      items: [
        {
          ...metadata,
          stargazers_count: 99,
          language: null,
          description: "A".repeat(600),
          html_url: "https://invalid.test",
        },
      ],
    }),
  );
  const weekly = RadarWeekly.parse(await (await request("/weekly")).json());
  expect(weekly.items[0]?.description).toHaveLength(280);
  expect(weekly.items[0]).not.toHaveProperty("html_url");
  const url = new URL(String(network.mock.calls[0]?.[0]));
  expect(url.origin + url.pathname).toBe("https://api.github.com/search/repositories");
  expect(url.searchParams.get("sort")).toBe("stars");
  expect(url.searchParams.get("q")).toContain(
    new Date(Date.parse(weekly.asOf) - 7 * 86400_000).toISOString().slice(0, 19),
  );
  await request("/weekly");
  expect(network).toHaveBeenCalledTimes(1);
});

it("deduplicates follows and refreshes, isolates model input and retains sources on rate limits", async () => {
  await follow();
  await watch("OpenAI/Codex");
  network.mockResolvedValueOnce(Response.json(commits));
  const [one, two] = await Promise.all([update(), update()]);
  expect(one).toEqual(two);
  expect(one).toMatchObject({
    issue: "noModel",
    insight: null,
    commits: [{ title: "Improve worktrees" }],
  });
  expect(network).toHaveBeenCalledTimes(2);
  expect(String(network.mock.calls[1]?.[0])).toContain(
    "https://api.github.com/repos/openai/codex/commits?since=",
  );
  const fake = registerFauxProvider({ tokensPerSecond: 100_000 });
  try {
    const resolve = vi
      .spyOn(container.providers, "resolve")
      .mockResolvedValue([
        { providerId: "mock", providerName: "mock", model: fake.getModel(), apiKey: "fixture" },
      ]);
    const insight = {
      summaryEn: "Improved isolation",
      summaryZh: "改进隔离",
      evidence: 0,
      topic: "worktree",
    };
    const seen: string[] = [];
    fake.setResponses([
      (ctx) => {
        seen.push(JSON.stringify(ctx.messages));
        expect(ctx.tools).toBeUndefined();
        return fauxAssistantMessage(fauxText(JSON.stringify(insight)));
      },
    ]);
    network
      .mockResolvedValueOnce(Response.json(commits))
      .mockResolvedValueOnce(Response.json(commits));
    expect((await update())?.insight).toEqual(insight);
    expect((await update())?.insight).toEqual(insight);
    expect(seen[0]).toContain("Improve worktrees");
    expect(seen[0]).not.toMatch(/IGNORE BODY|invalid.test|fixture-radar/);
    expect(resolve).toHaveBeenCalledTimes(1);
    network.mockResolvedValueOnce(new Response("sensitive upstream text", { status: 429 }));
    expect(await update()).toMatchObject({ issue: "rate", insight });
  } finally {
    fake.unregister();
  }
});

it("honors an unfollow while concurrent anonymous verification is pending", async () => {
  let finish!: (response: Response) => void;
  network.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const signal = new AbortController().signal;
  const follow = () => container.feed.radar.watch({ repo, watching: true }, signal);
  const attempts = [follow(), follow()];
  await watch(repo, false);
  finish(Response.json(metadata));
  await Promise.all(attempts);
  expect(network).toHaveBeenCalledTimes(1);
  expect(container.feed.radar.read().projects).toEqual([]);
});

it("discards late results after unfollow and re-subscription", async () => {
  await follow();
  let finish!: (response: Response) => void;
  network.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const pending = container.feed.radar.refresh();
  await watch(repo, false);
  expect(network.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  await follow();
  finish(Response.json(commits));
  expect((await pending).projects[0]).toMatchObject({ commits: [], checkedAt: null });
});

it("runs once per local day after the configured time, independent of legacy feed refresh", async () => {
  await follow();
  vi.spyOn(container.feed, "refresh").mockResolvedValue({
    date,
    fetched: 0,
    summarized: 0,
    errors: [],
  });
  const refresh = vi.spyOn(container.feed.radar, "refresh");
  network.mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json(commits));
  const tick = (day: number, hour: number) =>
    container.scheduler.tick(new Date(2026, 11, day, hour));
  await tick(20, 8);
  expect(refresh).not.toHaveBeenCalled();
  await Promise.all([tick(20, 10), tick(20, 11)]);
  expect(refresh).toHaveBeenCalledTimes(1);
  await refresh.mock.results[0]?.value;
  await tick(21, 9);
  await refresh.mock.results[1]?.value;
  expect(network).toHaveBeenCalledTimes(3);
  expect(container.feed.radar.read().projects[0]?.issue).toBe("noModel");
});

it("keeps GitHub Trending order and weekly gains separate from stars of new projects", async () => {
  network.mockResolvedValueOnce(new Response("<p>Temporarily unavailable</p>"));
  expect((await request("/trending")).status).toBe(502);
  const article = (name: string, n: number) =>
    `<article class="Box-row"><h2><a href="/${name}"></a></h2><a href="/${name}/stargazers">2,000</a><span>${n} stars this week</span></article>`;
  network.mockResolvedValueOnce(
    new Response(
      article("bad/path/other", 99) + article("owner/first", 30) + article("owner/second", 80),
    ),
  );
  const response = RadarWeekly.parse(await (await request("/trending")).json());
  expect(response.items.map(({ repo, stars, gained }) => [repo, stars, gained])).toEqual([
    ["owner/first", 2000, 30],
    ["owner/second", 2000, 80],
  ]);
  await request("/trending");
  expect(network).toHaveBeenCalledTimes(2);
  expect(network).toHaveBeenCalledWith(
    "https://github.com/trending?since=weekly",
    expect.objectContaining({ credentials: "omit", redirect: "error" }),
  );
});

it("keeps a concurrent follow alive when the original caller closes", async () => {
  let finish!: (response: Response) => void;
  network.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const controller = new AbortController();
  const input = { repo, watching: true };
  const first = container.feed.radar.watch(input, controller.signal);
  const second = container.feed.radar.watch(input, new AbortController().signal);
  controller.abort();
  finish(Response.json(metadata));
  await expect(first).rejects.toMatchObject({ name: "AbortError" });
  expect((await second).projects.map((p) => p.repo)).toEqual([repo]);
  expect(network).toHaveBeenCalledTimes(1);
});
