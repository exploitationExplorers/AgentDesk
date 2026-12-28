import { Client } from "pg";
import { TeamReminderQueue, TeamTaskDeadline } from "@agentdesk/shared";
import { describe, expect, it } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { PostgresTeamMemoryIndex, type TeamMemoryIndex } from "../src/services/team-memory-index";
import { createTeamApp } from "../src/team-app";

async function fixture(index?: TeamMemoryIndex) {
  const database = openDatabase(":memory:");
  const team = new TeamService(database.db, undefined, undefined, undefined, undefined, index);
  async function create(name: string) {
    const session = await team.create({
      name,
      ownerName: "Owner",
      goal: "Checkout",
      repository: "https://example.test/market.git",
      baseRevision: "b".repeat(40),
    });
    return { session, actor: await team.authenticate(session.token) };
  }
  const { session, actor } = await create("Market");
  const entry = await team.knowledge.create(actor, {
    title: "Shipping",
    source: "manual.md",
    content: "The postal code must be preserved.",
  });
  const approve = (version: number) =>
    team.knowledge.approve(actor, entry.id, {
      version,
      expectedLatestVersion: version,
      expectedReviewCount: version - 1,
    });
  return { database, team, actor, session, entry, create, approve };
}

describe("reviewed team memory", () => {
  it("isolates project sessions and rejects caller-supplied rooms or unreviewed revisions", async () => {
    const { team, database, session, create, approve } = await fixture();
    try {
      const app = createTeamApp(team, { adminKey: "t".repeat(40) });
      const request = (token: string, extra = {}) =>
        app.request("/team-api/v1/memory/recall", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ query: "postal code", ...extra }),
        });
      const other = await create("Other");
      expect(await (await request(session.token)).json()).toMatchObject({ references: [] });
      await approve(1);
      expect(await (await request(session.token)).json()).toMatchObject({
        references: [{ version: 1, source: "manual.md" }],
      });
      expect(await (await request(other.session.token)).json()).toMatchObject({ references: [] });
      expect((await request(other.session.token, { roomId: session.room.id })).status).toBe(400);
      expect((await request("invalid")).status).toBe(401);
    } finally {
      database.close();
    }
  });
  it("rechecks the approved version after ranking outside the transaction", async () => {
    let onRank: () => Promise<void> = async () => {};
    const { actor, entry, team, database, approve } = await fixture({
      rank: async () => {
        await onRank();
        return new Map([[entry.id, { score: 1, offset: 0 }]]);
      },
    });
    try {
      await approve(1);
      onRank = async () => {
        await team.knowledge.revise(actor, entry.id, {
          title: "Access",
          source: "manual.md",
          content: "Only members may edit",
          expectedVersion: 1,
        });
        await approve(2);
      };
      expect(await team.knowledge.contextForCommand(actor, "postal code")).toBeUndefined();
    } finally {
      database.close();
    }
  });
  it.runIf(process.env.AGENTDESK_TEST_MEMORY_PG)(
    "persists and ranks only current revisions in PostgreSQL with pgvector",
    async () => {
      const url = process.env.AGENTDESK_TEST_MEMORY_PG!;
      const index = new PostgresTeamMemoryIndex(url);
      const { actor, team, database, approve, entry } = await fixture(index);
      try {
        await index.initialize();
        await approve(1);
        const entries = await team.knowledge.list(actor);
        const query = "Shipping The postal code must be preserved";
        expect((await index.rank(actor.roomId, entries, query)).has(entry.id)).toBe(true);
        expect((await index.rank("other", entries, query)).size).toBe(0);
        expect((await team.knowledge.contextForCommand(actor, query))?.references[0]?.version).toBe(
          1,
        );
      } finally {
        database.close();
        await index.close();
      }
    },
  );
});

describe("team reminder HTTP boundary", () => {
  it("requires authentication, binds the queue to the active room and rejects forged receipts", async () => {
    const { team, database, actor, session } = await fixture();
    try {
      const app = createTeamApp(team, { adminKey: "t".repeat(40) });
      const path = "/team-api/v1/memory/reminders";
      const headers = {
        Authorization: `Bearer ${session.token}`,
        "Content-Type": "application/json",
      };
      expect((await app.request(path)).ok).toBe(false);
      expect(await (await app.request(path, { headers })).json()).toEqual({
        roomId: actor.roomId,
        total: 0,
        items: [],
      });
      for (const input of [
        { id: "a".repeat(64), action: "snooze" },
        { roomId: "other", id: "a".repeat(64), action: "acknowledge" },
      ]) {
        const response = await app.request(path + "/decisions", {
          method: "POST",
          headers,
          body: JSON.stringify(input),
        });
        expect([400, 409, 422]).toContain(response.status);
      }
      await expect(team.knowledge.reminderQueue({ ...actor, kind: "agent" })).rejects.toThrow();
    } finally {
      database.close();
    }
  });
});

describe("project deadlines and reminder delivery", () => {
  it("isolates writers and retains separate overdue and submission signals across restart and approval", async () => {
    const { team, database, actor, session, create } = await fixture();
    try {
      const invitation = await team.invite(actor);
      const contributor = await team.join({ code: invitation.code, name: "Contributor" });
      const human = await team.authenticate(contributor.token);
      const ticket = await team.pairCode(human);
      const agent = await team.pair({ code: ticket.code, name: "Runner" });
      const runner = await team.authenticate(agent.token);
      const other = await create("Other");
      const work = await team.createTask(actor, {
        title: "Check delivery",
        instructions: "Run tests",
        acceptance: ["Checks pass"],
        assigneeId: contributor.member.id,
      });
      const open = () => createTeamApp(new TeamService(database.db), { adminKey: "t".repeat(40) });
      let app = open();
      const request = (path: string, body?: unknown, token = session.token) =>
        app.request("/team-api/v1/memory/" + path, {
          method: body ? "POST" : "GET",
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      const list = async () => TeamReminderQueue.parse(await (await request("reminders")).json());
      const dueAt = new Date(Date.now() - 60000).toISOString();
      const input = { id: work.id, dueAt, expectedRevision: 0 };
      for (const token of [agent.token, contributor.token, other.session.token]) {
        expect([403, 404]).toContain((await request("deadlines", input, token)).status);
      }
      expect((await request("deadlines", { ...input, roomId: actor.roomId })).ok).toBe(false);
      expect((await list()).total).toBe(0);
      const competing = await Promise.all([
        request("deadlines", input),
        request("deadlines", { ...input, dueAt: new Date(Date.now() - 90000).toISOString() }),
      ]);
      expect(competing.map((response) => response.status).sort()).toEqual([200, 409]);
      const saved = TeamTaskDeadline.parse(await competing.find((response) => response.ok)!.json());
      expect(await (await request("deadlines", { ...input, dueAt: saved.dueAt })).json()).toEqual(
        saved,
      );
      expect(
        await (await request("deadlines", undefined, other.session.token)).json(),
      ).toMatchObject({ items: [] });
      const overdue = (await list()).items[0]!;
      expect(overdue.kind).toBe("overdue");
      await team.control(human, work.id, { action: "accept" });
      const claim = (await team.claim(runner))!;
      await team.submit(runner, work.id, {
        lease: claim.lease,
        delivery: {
          revision: "a".repeat(40),
          summary: "Private report",
          checks: [{ name: "Tests", exitCode: 0 }],
        },
      });
      app = open();
      const queue = await list();
      expect(queue.items.map((item) => item.kind)).toEqual(["overdue", "review"]);
      expect(queue.items[0]?.id).toBe(overdue.id);
      const decision = { id: queue.items[1]!.id, action: "acknowledge" };
      expect((await request("reminders/decisions", decision, other.session.token)).ok).toBe(false);
      expect((await request("reminders/decisions", decision)).ok).toBe(true);
      app = open();
      expect((await list()).items).toEqual([overdue]);
      await team.review(actor, work.id, { action: "revise", note: "Please verify again" });
      expect((await request("reminders/decisions", decision)).status).toBe(409);
      await team.control(human, work.id, { action: "accept" });
      const retry = (await team.claim(runner))!;
      await team.submit(runner, work.id, {
        lease: retry.lease,
        delivery: {
          revision: "c".repeat(40),
          summary: "Verified",
          checks: [{ name: "Tests", exitCode: 0 }],
        },
      });
      expect((await list()).items.map((item) => item.kind)).toEqual(["overdue", "review"]);
      await team.review(actor, work.id, { action: "approve", note: "Verified" });
      expect((await list()).total).toBe(0);
      expect(
        (await request("deadlines", { ...input, expectedRevision: 1, dueAt: null })).status,
      ).toBe(409);
    } finally {
      database.close();
    }
  });
});

it.runIf(process.env.AGENTDESK_TEST_MEMORY_PG)(
  "anchors reviewed excerpts to the winning passage beyond the first 4000 characters",
  async () => {
    const index = new PostgresTeamMemoryIndex(process.env.AGENTDESK_TEST_MEMORY_PG!);
    const { team, actor, database, approve, entry } = await fixture(index);
    try {
      await index.initialize();
      await approve(1);
      const clause = "An independent surveyor must witness the cargo inspection before departure.";
      const details = "Archive item. ".repeat(360);
      await team.knowledge.revise(actor, entry.id, {
        title: "Handbook",
        source: "handbook.md",
        content: details + clause,
        expectedVersion: 1,
      });
      await approve(2);
      const entries = await team.knowledge.list(actor);
      const hit = (await index.rank(actor.roomId, entries, clause)).get(entry.id);
      expect(hit?.offset).toBeGreaterThan(4000);
      const context = await team.knowledge.contextForCommand(actor, clause);
      expect(context?.text).toContain(clause);
      expect(context?.references[0]?.version).toBe(2);
      expect((await index.rank("elsewhere", entries, clause)).size).toBe(0);
    } finally {
      database.close();
      await index.close();
    }
  },
);

async function leasedDevelopmentTask(index: TeamMemoryIndex) {
  const context = await fixture(index);
  const { team, actor, approve } = context;
  await approve(1);
  const invitation = await team.invite(actor);
  const contributor = await team.join({ code: invitation.code, name: "Developer" });
  const human = await team.authenticate(contributor.token);
  const ticket = await team.pairCode(human);
  const credential = await team.pair({ code: ticket.code, name: "Runner" });
  const runner = await team.authenticate(credential.token);
  const work = await team.createTask(actor, {
    title: "配送表单",
    instructions: "核对邮编字段",
    acceptance: ["联调通过"],
    assigneeId: human.memberId,
  });
  await team.control(human, work.id, { action: "accept" });
  const claim = (await team.claim(runner))!;
  const read = () => team.taskMemory(runner, work.id, { lease: claim.lease });
  return { ...context, read, human, work, claim, runner };
}

it("ranks runner memory outside the lock and discards a result when the lease is stopped", async () => {
  let interrupt = async () => {};
  let calls = 0;
  const { read, team, human, work, database, entry, actor, claim, runner } =
    await leasedDevelopmentTask({
      async rank(roomId, entries, query) {
        calls++;
        expect(roomId).toBe(actor.roomId);
        expect(entries.map((item) => item.id)).toEqual([entry.id]);
        expect(query).toContain(work.instructions);
        await interrupt();
        return new Map([[entry.id, { score: 1, offset: 0 }]]);
      },
    });
  try {
    expect((await read()).knowledge?.text).toContain("postal code");
    expect((await team.taskKnowledge(runner, work.id, { lease: claim.lease }))?.text).toContain(
      "postal code",
    );
    interrupt = async () => {
      await team.control(human, work.id, { action: "stop" });
    };
    await expect(read()).rejects.toThrow();
    await expect(read()).rejects.toThrow();
    expect(calls).toBe(3);
  } finally {
    database.close();
  }
});

it("does not apply a stale semantic hit to a newly reviewed version in the runner", async () => {
  const { read, team, database, entry, actor, approve } = await leasedDevelopmentTask({
    async rank() {
      await team.knowledge.revise(actor, entry.id, {
        title: "Accounts",
        content: "Keep account records.",
        source: "manual.md",
        expectedVersion: 1,
      });
      await approve(2);
      return new Map([[entry.id, { score: 1, offset: 0 }]]);
    },
  });
  try {
    expect((await read()).knowledge).toBeNull();
    expect((await team.knowledge.list(actor))[0]?.approvedVersion).toBe(2);
  } finally {
    database.close();
  }
});

it.runIf(process.env.AGENTDESK_TEST_MEMORY_PG)(
  "shares cold indexing across long documents and advances past a full batch",
  async () => {
    const index = new PostgresTeamMemoryIndex(process.env.AGENTDESK_TEST_MEMORY_PG!);
    const { database, entry, actor } = await fixture(index);
    try {
      await index.initialize();
      const clause =
        "The replacement valve must pass two independent pressure checks before shipment.";
      const entries = Array.from({ length: 14 }, (_, i) => ({
        ...entry,
        id: `${entry.id}-${i}`,
        approvedVersion: 1,
        revisions: entry.revisions.map((revision) => ({
          ...revision,
          content: i === 1 ? clause : "Archive. ".repeat(i === 0 ? 600 : 3),
        })),
      }));
      const hits = await index.rank(actor.roomId, entries, clause);
      expect(hits.has(entries[1]!.id)).toBe(true);
      const tail = entries.at(-1)!;
      tail.revisions[0]!.content = "Only a certified welder can inspect the central heating unit.";
      const second = await index.rank(actor.roomId, entries, tail.revisions[0]!.content);
      expect(second.has(tail.id)).toBe(true);
    } finally {
      database.close();
      await index.close();
    }
  },
);

it.runIf(process.env.AGENTDESK_TEST_MEMORY_PG)(
  "prunes obsolete passages without resurrecting old fills or losing a reviewed rollback",
  async () => {
    const url = process.env.AGENTDESK_TEST_MEMORY_PG!;
    const index = new PostgresTeamMemoryIndex(url);
    const client = new Client({ connectionString: url });
    const { team, database, actor, entry, approve } = await fixture(index);
    try {
      await index.initialize();
      await client.connect();
      const keys = async () =>
        (
          await client.query<{ revision_key: string }>(
            "SELECT revision_key FROM agentdesk_reviewed_memory WHERE room_id=$1 AND entry_id=$2",
            [actor.roomId, entry.id],
          )
        ).rows.map((r) => r.revision_key);
      const original = await approve(1);
      const rank = async (item: typeof original) =>
        index.rank(
          actor.roomId,
          [item],
          item.revisions.find((r) => r.version === item.approvedVersion)!.content,
        );
      await rank(original);
      expect(await keys()).toHaveLength(1);
      await team.knowledge.revise(actor, entry.id, {
        title: "Revised",
        source: "manual.md",
        content: "New inspection rule",
        expectedVersion: 1,
      });
      const revised = await approve(2);
      await expect.poll(keys).toHaveLength(0);
      await rank(revised);
      expect((await rank(original)).size).toBe(0);
      expect(await keys()).toEqual([entry.id + ":2:p1:0"]);
      const rollback = await team.knowledge.approve(actor, entry.id, {
        version: 1,
        expectedLatestVersion: 2,
        expectedReviewCount: 2,
      });
      await rank(rollback);
      expect(await keys()).toEqual([entry.id + ":1:p1:0"]);
      await index.reconcile({
        ...rollback,
        approvedVersion: null,
        withdrawnAt: new Date().toISOString(),
      });
      expect((await rank(rollback)).size).toBe(0);
      expect(await keys()).toEqual([]);
    } finally {
      database.close();
      await client.end();
      await index.close();
    }
  },
);

it.runIf(process.env.AGENTDESK_TEST_MEMORY_PG && process.env.AGENTDESK_TEST_BGE_URL)(
  "recalls Chinese billiards paraphrases and abstains on unrelated questions",
  async () => {
    const index = new PostgresTeamMemoryIndex(process.env.AGENTDESK_TEST_MEMORY_PG!, {
      ollamaBaseUrl: process.env.AGENTDESK_TEST_BGE_URL,
      ollamaModel: "quentinz/bge-small-zh-v1.5:latest",
    });
    const { team, actor, database } = await fixture(index);
    try {
      await index.initialize();
      const examples = [
        [
          "器材导入",
          "台球用品表格入库前已核对14行，检查重复编号和公式，核验重量。",
          "球具批量上传共验过几条？",
        ],
        [
          "品牌展示顺序",
          "置顶由序号升序决定，若编号相同则按创建时间排序。",
          "品牌列表谁会显示在第一位？",
        ],
        ["约球列表", "城市切换后重置分页，保留已选日期。", "改城市后约球日期会丢吗？"],
      ] as const;
      for (const [title, content] of examples) {
        const row = await team.knowledge.create(actor, { title, content, source: title + ".md" });
        await team.knowledge.approve(actor, row.id, {
          version: 1,
          expectedLatestVersion: 1,
          expectedReviewCount: 0,
        });
      }
      const entries = (await team.knowledge.list(actor)).filter((e) => e.approvedVersion);
      for (const [title, , query] of [
        ...examples,
        ["器材导入", "", "球杆清单预检了多少条记录？"],
        ["约球列表", "", "换地区时比赛日还在吗？"],
      ] as const) {
        const matches = await index.rank(actor.roomId, entries, query);
        expect([...matches.keys()]).toEqual([
          entries.find((e) => e.revisions[0]?.title === title)?.id,
        ]);
      }
      for (const [title, , query] of [
        ...examples,
        ["器材导入", "", "球杆清单预检了多少条记录？"],
        ["器材导入", "", "球具批量上传共验过几条？只回答阿拉伯数字。"],
        ["器材导入", "", "球杆导入前一共查了多少条？"],
        ["品牌展示顺序", "", "厂牌谁排在最前面？"],
        ["约球列表", "", "换地区时比赛日还在吗？"],
        ["品牌展示顺序", "", "继续，按表列出厂牌谁排在最前面？再说上海哪好玩？"],
      ] as const) {
        const context = await team.knowledge.contextForCommand(actor, query);
        expect(context?.references.map((reference) => reference.title)).toEqual([title]);
      }
      for (const query of [
        "今天的天气怎么样？",
        "我想吃披萨",
        "你是谁",
        "台球杆要多少钱？",
        "球杆在哪里买？",
        "今晚的球局要多少钱？",
        "哪个城市最适合打球？",
      ]) {
        expect((await index.rank(actor.roomId, entries, query)).size).toBe(0);
        expect(await team.knowledge.contextForCommand(actor, query)).toBeUndefined();
      }
    } finally {
      database.close();
      await index.close();
    }
  },
  20000,
);
