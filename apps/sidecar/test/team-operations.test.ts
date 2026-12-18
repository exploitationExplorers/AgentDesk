import { randomUUID } from "node:crypto";
import {
  TeamOperation,
  TeamOperationPage,
  type TeamOperationInput,
  type TeamSession,
} from "@agentdesk/shared";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import { openDatabase, type DbHandle } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";

const project = {
  name: "Support Portal",
  ownerName: "Owner",
  goal: "Prepare a release",
  repository: "https://example.com/team/portal.git",
  baseRevision: "a".repeat(40),
};
let db: DbHandle;
let service: TeamService;
beforeEach(() => {
  db = openDatabase(":memory:");
  service = new TeamService(db.db);
});
afterEach(() => db.close());

async function fixture() {
  const owner = await service.create(project);
  const root = await service.authenticate(owner.token);
  const invite = await service.invite(root);
  const member = await service.join({ code: invite.code, name: "Operator" });
  const human = await service.authenticate(member.token);
  const pair = await service.pairCode(root);
  const agent = await service.pair({ code: pair.code, name: "Paired Agent" });
  const bot = await service.authenticate(agent.token);
  return { owner, root, member, human, agent, bot };
}

function proposal(
  value: string,
  sourceMessageId?: string,
): Extract<TeamOperationInput, { tool: "project.goal.update" }> {
  return { requestId: randomUUID(), tool: "project.goal.update", value, sourceMessageId };
}

it("preserves the approved preview, commits once and returns the stored receipt through the team API", async () => {
  const { root, owner, human, member, agent } = await fixture();
  const message = await service.message(human, {
    requestId: randomUUID(),
    content: "Release target",
  });
  const app = createTeamApp(service, { adminKey: "test" });
  const request = (session: TeamSession, path = "", body?: unknown) =>
    app.request(`/team-api/v1/operations${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: `Bearer ${session.token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const input = proposal("Ship a pilot to the test team", message.id);
  const created = await request(agent, "", input);
  expect(created.status).toBe(201);
  expect(TeamOperation.parse(await created.json())).toMatchObject({
    id: input.requestId,
    status: "pending",
    sourceMessageId: message.id,
    requester: { memberId: owner.member.id, kind: "agent" },
    preview: { targetId: owner.room.id, before: { value: project.goal }, after: input.value },
  });
  expect((await request(agent, "", input)).status).toBe(201);
  expect((await request(agent, "", { ...input, value: "changed proposal" })).status).toBe(409);
  const path = `/${input.requestId}/action`;
  expect((await request(member, path, { action: "approve" })).status).toBe(403);
  expect((await request(agent, path, { action: "approve" })).status).toBe(403);
  expect((await request(owner, path, { action: "execute" })).status).toBe(409);
  expect((await request(owner, path, { action: "approve" })).status).toBe(200);
  expect((await service.detail(root)).room.goal).toBe(project.goal);
  expect((await request(owner, path, { action: "execute", value: "substituted" })).status).toBe(
    400,
  );
  const results = await Promise.all([
    request(owner, path, { action: "execute" }),
    request(owner, path, { action: "execute" }),
  ]);
  expect(results.map((result) => result.status)).toEqual([200, 200]);
  const [first, second] = await Promise.all(
    results.map(async (result) => TeamOperation.parse(await result.json())),
  );
  expect(first).toEqual(second);
  expect(first).toMatchObject({
    status: "completed",
    approval: { memberId: owner.member.id },
    execution: { memberId: owner.member.id, observed: { value: input.value } },
  });
  const restarted = new TeamService(db.db);
  const detail = await restarted.detail(await restarted.authenticate(owner.token));
  expect(detail.room.goal).toBe(input.value);
  expect(
    detail.messages.filter((message) => message.content.includes("项目目标已更新")),
  ).toHaveLength(1);
  const page = TeamOperationPage.parse(await (await request(member)).json());
  expect(page.items).toEqual([first]);
});

it("blocks cross-room references, revoked actors and stale approvals even when the target text was restored", async () => {
  const { root, human, member, bot } = await fixture();
  const other = await service.authenticate((await service.create(project)).token);
  const message = await service.message(other, {
    requestId: randomUUID(),
    content: "Another project",
  });
  await expect(service.operations.request(human, proposal("New goal", message.id))).rejects.toThrow(
    "来源消息不属于此项目",
  );
  const stale = await service.operations.request(human, proposal("Stale value"));
  await service.operations.act(root, stale.id, { action: "approve" });
  expect((await service.operations.list(other)).items).toEqual([]);
  await expect(service.operations.act(other, stale.id, { action: "execute" })).rejects.toThrow(
    "运营操作不存在",
  );

  for (const value of ["Another goal", project.goal]) {
    const current = await service.operations.request(root, proposal(value));
    await service.operations.act(root, current.id, { action: "approve" });
    await service.operations.act(root, current.id, { action: "execute" });
  }
  const conflict = await service.operations.act(root, stale.id, { action: "execute" });
  expect(conflict).toMatchObject({
    status: "conflicted",
    execution: { observed: { value: project.goal } },
  });
  expect((await service.detail(root)).room.goal).toBe(project.goal);

  const revoked = await service.operations.request(bot, proposal("Withdrawn value"));
  await service.operations.act(root, revoked.id, { action: "approve" });
  await service.operations.act(root, revoked.id, { action: "revoke" });
  await expect(service.operations.act(root, revoked.id, { action: "execute" })).rejects.toThrow();
  const rejected = await service.operations.request(human, proposal("Rejected value"));
  await service.operations.act(root, rejected.id, { action: "reject" });
  await expect(service.operations.act(root, rejected.id, { action: "approve" })).rejects.toThrow();
  await service.revoke(root, member.member.id);
  await expect(service.operations.list(human)).rejects.toThrow();
  expect((await service.detail(root)).room.goal).toBe(project.goal);
});

it("rolls back the goal and audit message if storing the receipt fails", async () => {
  const { root } = await fixture();
  const operation = await service.operations.request(root, proposal("Ready for pilot"));
  await service.operations.act(root, operation.id, { action: "approve" });
  db.raw.exec(`CREATE TRIGGER fail_receipt BEFORE UPDATE ON documents
    WHEN NEW.collection = 'team_operations' BEGIN SELECT RAISE(ABORT, 'test write failure'); END;`);
  await expect(service.operations.act(root, operation.id, { action: "execute" })).rejects.toThrow();
  const detail = await service.detail(root);
  expect(detail.room.goal).toBe(project.goal);
  expect(detail.messages.some((message) => message.content.includes("项目目标已更新"))).toBe(false);
  expect((await service.operations.list(root)).items[0]?.status).toBe("approved");
  db.raw.exec("DROP TRIGGER fail_receipt");
  expect(await service.operations.act(root, operation.id, { action: "execute" })).toMatchObject({
    status: "completed",
  });
});

it("filters the room's operation history by message before applying the page cursor", async () => {
  const { root, human, member } = await fixture();
  const message = await service.message(human, { requestId: randomUUID(), content: "Pilot goal" });
  const first = await service.operations.request(human, proposal("First draft", message.id));
  const other = await service.operations.request(human, proposal("Unrelated draft"));
  for (let index = 0; index < 20; index++) {
    await service.operations.request(human, proposal(`Draft ${index + 2}`, message.id));
  }
  const app = createTeamApp(service, { adminKey: "test" });
  const read = (query: Record<string, string>, token = member.token) =>
    app.request(`/team-api/v1/operations?${new URLSearchParams(query)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  const filter = { sourceMessageId: message.id };
  const page = TeamOperationPage.parse(await (await read(filter)).json());
  expect(page.items).toHaveLength(20);
  expect(page.items.every((item) => item.sourceMessageId === message.id)).toBe(true);
  expect(page.nextBefore).toBe(page.items.at(-1)?.id);
  if (!page.nextBefore) throw new Error("Expected a second page of message operations");
  const next = await read({ ...filter, before: page.nextBefore });
  expect(TeamOperationPage.parse(await next.json())).toEqual({ items: [first] });
  expect((await read({ ...filter, before: other.id })).status).toBe(404);
  expect((await read({ sourceMessageId: "invalid" })).status).toBe(400);
  const otherRoom = await service.create({ ...project, name: "Unrelated project" });
  expect(TeamOperationPage.parse(await (await read(filter, otherRoom.token)).json()).items).toEqual(
    [],
  );
  expect((await service.operations.list(root)).items).toHaveLength(20);
});
