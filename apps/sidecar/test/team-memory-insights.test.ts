import { expect, it } from "vite-plus/test";
import type { ProjectKnowledgeEntry, ProjectKnowledgeConflictRecord } from "@agentdesk/shared";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";
import { sqliteDocuments } from "../src/services/storage/async-documents";
import { reviewedContext } from "../src/services/team-memory";

async function fixture() {
  const database = openDatabase(":memory:");
  const team = new TeamService(database.db);
  const session = await team.create({ name: "台球", ownerName: "Owner", goal: "Review" });
  const actor = await team.authenticate(session.token);
  const add = async (title: string, content: string, source: string) => {
    const entry = await team.knowledge.create(actor, { title, content, source });
    return team.knowledge.approve(actor, entry.id, {
      version: 1,
      expectedLatestVersion: 1,
      expectedReviewCount: 0,
    });
  };
  const brand = await add("品牌排序", "按编号升序", "a.md");
  const ledger = team.knowledge.ledger;
  const store = sqliteDocuments<ProjectKnowledgeEntry>(
    database.db,
    "team_knowledge:" + actor.roomId,
  );
  return { database, team, session, actor, add, brand, ledger, store };
}

it("requires an authenticated project member and denies foreign keys and supplied room ids", async () => {
  const { database, team, session, actor, ledger } = await fixture();
  try {
    const app = createTeamApp(team, { adminKey: "x".repeat(40) });
    const post = (token: string, value: unknown) =>
      app.request("/team-api/v1/memory/insights", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify(value),
      });
    const peer = await team.create({ name: "Other", ownerName: "Peer", goal: "Test" });
    const sample = await ledger.record(
      actor,
      undefined,
      0,
      [],
      12,
      18,
      new AbortController().signal,
    );
    expect((await post("invalid", {})).status).toBe(401);
    expect((await post(peer.token, { roomId: actor.roomId })).status).toBe(400);
    expect(
      (await post(peer.token, { rating: { sampleId: sample.sampleId, verdict: "missed" } })).status,
    ).toBe(409);
    const reply = await post(session.token, {});
    expect(reply.headers.get("cache-control")).toBe("no-store");
    expect(await reply.json()).toMatchObject({
      stats: { samples: 1, hits: 0, tokens: 18, p95Ms: 12 },
    });
    expect(await (await post(peer.token, {})).json()).toMatchObject({ stats: { samples: 0 } });
  } finally {
    database.close();
  }
});

it("suggests duplicates, divergent titles and overdue reviews, excluding unapproved drafts", async () => {
  const { database, team, actor, add, ledger, store } = await fixture();
  try {
    await add("品牌规则", "按编号升序", "b.md");
    await add("品牌排序", "按编号降序", "c.md");
    const old = await add("旧说明", "历史内容", "d.md");
    await store.update(old.id, (doc) => ({
      ...doc,
      reviews: doc.reviews.map((r) => ({ ...r, reviewDueAt: "2020-01-01T00:00:00.000Z" })),
    }));
    await team.knowledge.create(actor, {
      title: "隐藏草稿",
      content: "按编号升序",
      source: "hidden.md",
    });
    const results = await ledger.inspect(actor, {});
    expect(results.issues.map((i) => i.kind).sort()).toEqual(["divergent", "duplicate", "expired"]);
    expect(JSON.stringify(results)).not.toMatch(/隐藏草稿|按编号升序|历史内容/);
  } finally {
    database.close();
  }
});

it("blocks reopening after a conflict is filed and keeps the two reviewed versions intact", async () => {
  const { database, team, actor, add, brand, ledger, store } = await fixture();
  try {
    const context = await team.knowledge.contextForCommand(actor, "品牌排序");
    const sample = await ledger.record(
      actor,
      undefined,
      0,
      context!.references,
      20,
      15,
      new AbortController().signal,
    );
    const other = await add("新版排序", "按编号降序", "b.md");
    const conflicts = sqliteDocuments<ProjectKnowledgeConflictRecord>(
      database.db,
      "team_knowledge_conflicts:" + actor.roomId,
    );
    await conflicts.put({
      id: crypto.randomUUID(),
      projectId: actor.roomId,
      topic: "排序",
      createdAt: new Date().toISOString(),
      decision: null,
      evidence: [
        {
          entryId: brand.id,
          version: 1,
          projectId: actor.roomId,
          source: "a.md",
          title: "品牌排序",
          excerpt: "按编号升序",
        },
        {
          entryId: other.id,
          version: 1,
          projectId: actor.roomId,
          source: "b.md",
          title: "新版排序",
          excerpt: "按编号降序",
        },
      ],
    });
    const result = await ledger.inspect(actor, {});
    expect(result.topics).toEqual([]);
    expect(result.issues[0]?.kind).toBe("conflict");
    expect(await ledger.resume(actor, undefined, 0, sample.sampleId)).toBeUndefined();
    expect(await team.knowledge.contextForCommand(actor, "品牌排序")).toBeUndefined();
    expect((await store.list()).map((e) => e.approvedVersion)).toEqual([1, 1]);
  } finally {
    database.close();
  }
});

it("prefers a semantically relevant document over incidental body text and never boosts a non-match", async () => {
  const { database, actor, team, add, brand } = await fixture();
  try {
    await add("其他文档", "提到重量", "noise.md");
    const view = await team.knowledge.commandSources(actor);
    const matches = new Map([[brand.id, { score: 0.8, offset: 0 }]]);
    const result = reviewedContext(view, "重量", undefined, matches, view.eligible);
    expect(result?.references[0]?.entryId).toBe(brand.id);
    expect(reviewedContext(view, "无关")).toBeUndefined();
  } finally {
    database.close();
  }
});
