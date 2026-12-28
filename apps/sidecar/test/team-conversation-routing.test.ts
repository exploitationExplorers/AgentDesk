import { expect, it, vi } from "vite-plus/test";
import { buildModel, type CompleteOptions } from "@agentdesk/agent-core";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { TeamCommandPlanner } from "../src/services/team-command-planner";
import { conversationRoute, recallQuery } from "../src/services/team-conversation-routing";
import type { TeamMemoryIndex } from "../src/services/team-memory-index";

const input = {
  question: "厂牌谁排在最前面？",
  includeKnowledge: true,
  history: [],
  withRouting: true,
} as const;
const history = [{ question: input.question, answer: "优先使用序号" }];
const answer = { kind: "answer", answer: "已核对" };
const proposal = { kind: "request", answer: "等待复核", draft: "修改项目目标为预检" };
const provider = {
  id: "test",
  name: "test",
  api: "openai-completions" as const,
  baseUrl: "https://example.test",
};
const resolve = async () => ({
  providerId: provider.id,
  providerName: provider.name,
  apiKey: "fixture",
  model: buildModel(provider, "test"),
});

async function setup(index?: TeamMemoryIndex) {
  const db = openDatabase(":memory:");
  const team = new TeamService(db.db, undefined, undefined, undefined, undefined, index);
  const owner = await team.authenticate(
    (await team.create({ name: "台球部落", ownerName: "Owner", goal: "Review" })).token,
  );
  const guest = await team.authenticate(
    (await team.join({ code: (await team.invite(owner)).code, name: "Ops" })).token,
  );
  await team.changeAccess(owner, {
    kind: "role",
    revision: 0,
    memberId: guest.memberId,
    role: "operations",
  });
  const doc = { title: "品牌展示顺序", content: "置顶由序号升序决定", source: "brands.md" };
  const entry = await team.knowledge.create(owner, doc);
  await team.knowledge.approve(owner, entry.id, {
    version: 1,
    expectedLatestVersion: 1,
    expectedReviewCount: 0,
  });
  const deny = (capability: "knowledge" | "plan") =>
    team.changeAccess(owner, {
      kind: "grant",
      revision: 1,
      role: "operations",
      capability,
      grant: "deny",
    });
  const harness = (respond: (options: CompleteOptions) => Promise<unknown>) => {
    const planner = new TeamCommandPlanner(team, resolve, async (options) => ({
      text: JSON.stringify(await respond(options)),
      stopReason: "stop",
    }));
    return (raw: unknown = input, actor = guest) =>
      planner.converse(actor, raw, new AbortController().signal);
  };
  return { db, team, owner, guest, entry, doc, deny, harness };
}

it("separates search text from formatting, topic changes and approval-like words", () => {
  const mixed = "继续，按表列出球具批量上传共验过几条？只回答阿拉伯数字。再说上海哪好玩？";
  const route = (question: string) => conversationRoute({ ...input, history, question });
  expect(route(mixed)).toMatchObject({ route: "followup", query: "球具批量上传共验过几条？" });
  expect(recallQuery("品牌列表谁会显示在第一位？")).toBe("品牌谁会显示在第一位？");
  expect(recallQuery("球杆清单预检了多少条记录？")).toBe("球杆清单预检了多少条记录？");
  expect(route("继续").query).toBe("品牌谁排在最前面？");
  expect(route("再说上海哪好玩？").query).toBe("");
  expect(route("分析品牌顺序风险").route).toBe("analysis");
  for (const q of [
    "继续执行",
    "确认",
    "怎么修改排序",
    "调整排序？",
    "请修改排序，但不要执行",
    "你好，分析品牌风险",
  ])
    expect(["proposal", "quick"]).not.toContain(route(q).route);
});

it("keeps old response shapes, records reported usage and bypasses retrieval on quick turns", async () => {
  const rank = vi.fn(async () => new Map());
  const { db, harness, guest } = await setup({ rank });
  try {
    const prompts: string[] = [];
    const ask = harness(async (opts) => {
      prompts.push(String(opts.prompt));
      opts.onUsage?.(
        {
          input: 11,
          output: 4,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 15,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        opts.models[0]!,
        11,
      );
      return answer;
    });
    const quick = await ask({ ...input, question: "你是谁？", history });
    expect(quick.routing).toMatchObject({ route: "quick", hits: 0, tokens: 15 });
    expect(prompts[0]).not.toMatch(/置顶|优先使用/);
    expect(rank).not.toHaveBeenCalled();
    const mixed = "继续，按表列出厂牌谁排在最前面？再说上海哪好玩？";
    const result = await ask({ ...input, question: mixed, history });
    expect(result.routing).toMatchObject({ route: "followup", hits: 1 });
    expect(prompts[1]).toContain(mixed);
    expect(prompts[1]).toContain("置顶");
    expect(await ask({ question: "你好", history: [] })).not.toHaveProperty("routing");
    await expect(ask({ ...input, route: "proposal" })).rejects.toThrow();
    await expect(ask(input, { ...guest, kind: "agent" })).rejects.toThrow();
    expect(prompts).toHaveLength(3);
  } finally {
    db.close();
  }
});

it("rejects unsolicited actions and never publishes or executes even a valid draft", async () => {
  const { db, harness, team, owner } = await setup();
  try {
    const ask = harness(async () => proposal);
    const before = await team.detail(owner);
    for (const question of ["确认", "继续", "如何更新目标？", "你是谁", "修改项目目标，但不要执行"])
      await expect(ask({ ...input, question, history })).rejects.toThrow(
        "TEAM_CONVERSATION_FAILED",
      );
    const result = await ask({ ...input, question: "修改项目目标为预检" });
    expect(result.routing?.route).toBe("proposal");
    expect(result.reply).toEqual(proposal);
    const after = await team.detail(owner);
    expect(after.messages).toEqual(before.messages);
    expect(after.tasks).toEqual(before.tasks);
    expect(after.room.goal).toBe("Review");
    expect((await team.operations.list(owner)).items).toEqual([]);
  } finally {
    db.close();
  }
});

it("does not let plan access override an explicit knowledge denial", async () => {
  const rank = vi.fn(async () => new Map());
  const { db, harness, deny } = await setup({ rank });
  try {
    const complete = vi.fn(async () => answer);
    await deny("knowledge");
    await expect(harness(complete)()).rejects.toThrow("TEAM_ACCESS_DENIED");
    expect(rank).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
    expect(
      (await harness(complete)({ ...input, includeKnowledge: false })).references,
    ).toBeUndefined();
  } finally {
    db.close();
  }
});

it.each(["embedding", "model"])(
  "cancels a pending %s on revocation without awaiting a late provider",
  async (phase) => {
    let signal: AbortSignal | undefined;
    let started!: () => void;
    const ready = new Promise<void>((done) => {
      started = done;
    });
    const wait = (value?: AbortSignal) => {
      signal = value;
      started();
      return new Promise<never>(() => {});
    };
    const { db, harness, deny } = await setup(
      phase === "embedding" ? { rank: (_room, _rows, _q, s) => wait(s) } : undefined,
    );
    try {
      const pending = harness(async (opts) => wait(opts.signal))();
      const denied = expect(pending).rejects.toThrow("TEAM_ACCESS_DENIED");
      await ready;
      await deny("plan");
      await denied;
      expect(signal?.aborted).toBe(true);
    } finally {
      db.close();
    }
  },
);

it("discards an answer after its approved source has changed", async () => {
  const { db, harness, team, owner, doc, entry } = await setup();
  try {
    const ask = harness(async () => {
      await team.knowledge.revise(owner, entry.id, {
        ...doc,
        content: "改为降序",
        expectedVersion: 1,
      });
      await team.knowledge.approve(owner, entry.id, {
        version: 2,
        expectedLatestVersion: 2,
        expectedReviewCount: 1,
      });
      return answer;
    });
    await expect(ask()).rejects.toThrow("TEAM_COMMAND_SOURCE_CHANGED");
  } finally {
    db.close();
  }
});
