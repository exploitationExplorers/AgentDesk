import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import { openDatabase, type DbHandle } from "../src/db/client";
import { TeamService } from "../src/services/team";

let database: DbHandle;
let service: TeamService;
beforeEach(() => {
  database = openDatabase(":memory:");
  service = new TeamService(database.db);
});
afterEach(() => database.close());
async function fixture() {
  const room = await service.create({
    name: "Studio",
    ownerName: "Lin",
    goal: "Launch",
    repository: "https://example.test/store.git",
    baseRevision: "a".repeat(40),
  });
  const owner = await service.authenticate(room.token);
  const session = await service.join({ code: (await service.invite(owner)).code, name: "Sam" });
  const member = await service.authenticate(session.token);
  const role = { kind: "role", revision: 0, memberId: member.memberId, role: "product" };
  return { owner, member, role };
}
it("limits policy edits to the local human owner and rejects stale revisions and direct writes", async () => {
  const { owner, member, role } = await fixture();
  const other = await fixture();
  for (const denied of [
    member,
    other.owner,
    { ...owner, deviceId: "phone" },
    { ...owner, kind: "agent" as const },
  ])
    await expect(service.changeAccess(denied, role)).rejects.toThrow();
  await expect(
    service.changeAccess(owner, { ...role, memberId: owner.memberId }),
  ).rejects.toThrow();
  await service.changeAccess(owner, role);
  await expect(service.changeAccess(owner, role)).rejects.toThrow("TEAM_POLICY_CHANGED");
  await expect(
    service.changeAccess(owner, {
      kind: "grant",
      revision: 1,
      role: "product",
      capability: "productionOrder",
      grant: "allow",
    }),
  ).rejects.toThrow("TEAM_GRANT_INVALID");
  const preview = { targetQuery: "One", anchorQuery: "Two", placement: "before" };
  for (const environment of ["production", "test"])
    await expect(
      service.operations.previewOrder(member, { ...preview, environment }),
    ).rejects.toThrow("TEAM_ACCESS_DENIED");
  const entry = await service.knowledge.create(member, {
    title: "API",
    source: "api.md",
    content: "Reviewed manually",
  });
  await expect(
    service.knowledge.approve(member, entry.id, {
      version: 1,
      expectedLatestVersion: 1,
      expectedReviewCount: 0,
    }),
  ).rejects.toThrow();
});
it("rechecks access after approval and delivers one receipt per transition to the original discussion", async () => {
  const { owner, member, role } = await fixture();
  await service.changeAccess(owner, role);
  const source = await service.message(member, { requestId: randomUUID(), content: "Update goal" });
  const input = {
    requestId: randomUUID(),
    tool: "project.goal.update",
    value: "Launch tomorrow",
    sourceMessageId: source.id,
  };
  const op = await service.operations.request(member, input);
  await service.operations.request(member, input);
  const act = (action: string) => service.operations.act(owner, op.id, { action });
  await act("approve");
  await act("approve");
  const rule = { kind: "grant", role: "product", capability: "goal" };
  await service.changeAccess(owner, { ...rule, revision: 1, grant: "deny" });
  await expect(act("execute")).rejects.toThrow("TEAM_ACCESS_DENIED");
  expect((await service.detail(owner)).room.goal).toBe("Launch");
  await service.changeAccess(owner, { ...rule, revision: 2, grant: "review" });
  await act("execute");
  await act("execute");
  const receipts = (await service.detail(member)).messages.filter(
    (message) => message.replyToId === source.id,
  );
  expect(receipts.map((message) => message.operationReceipt?.status)).toEqual([
    "pending",
    "approved",
    "completed",
  ]);
  expect(
    receipts.every(
      (message) =>
        message.operationReceipt?.operationId === op.id && message.authorKind === "system",
    ),
  ).toBe(true);
});
it("pins an approved Skill, rejects foreign pins, and stops a lease when the runner is unmounted", async () => {
  const { owner, member } = await fixture();
  const session = await service.pair({
    code: (await service.pairCode(member)).code,
    name: "Local",
  });
  const agent = await service.authenticate(session.token);
  const draft = { title: "Formatting", source: "SKILL.md", content: "Preserve the public schema." };
  const entry = await service.knowledge.create(owner, draft);
  const pin = { entryId: entry.id, version: 1 };
  const mount = {
    kind: "mount",
    memberId: member.memberId,
    revision: 0,
    connectedAt: session.member.connectedAt,
    mount: { active: true, surface: "code", skill: pin },
  };
  await expect(service.changeAccess(owner, mount)).rejects.toThrow("TEAM_SKILL_UNAVAILABLE");
  await service.knowledge.approve(owner, entry.id, {
    version: 1,
    expectedLatestVersion: 1,
    expectedReviewCount: 0,
  });
  await expect(service.knowledge.skill((await fixture()).owner.roomId, pin)).rejects.toThrow();
  await service.changeAccess(owner, mount);
  const task = await service.createTask(owner, {
    title: "Checkout",
    assigneeId: member.memberId,
    instructions: "Check addresses",
    acceptance: ["Tests"],
  });
  await service.control(member, task.id, { action: "accept" });
  const claim = await service.claim(agent);
  const lease = claim!.lease;
  expect((await service.taskKnowledge(agent, task.id, { lease }))?.text).toContain(draft.content);
  expect((await service.taskMemory(agent, task.id, { lease })).knowledge).toBeNull();
  await service.changeAccess(owner, {
    ...mount,
    revision: 1,
    mount: { ...mount.mount, active: false },
  });
  await expect(service.taskMemory(agent, task.id, { lease })).rejects.toThrow();
  await expect(service.progress(agent, task.id, { lease, progress: "Running" })).rejects.toThrow();
  await expect(service.control(member, task.id, { action: "retry" })).rejects.toThrow(
    "TEAM_RUNNER_DISABLED",
  );
  await service.knowledge.revise(owner, entry.id, {
    ...draft,
    content: "New instructions",
    expectedVersion: 1,
  });
  await service.knowledge.approve(owner, entry.id, {
    version: 2,
    expectedLatestVersion: 2,
    expectedReviewCount: 1,
  });
  await expect(service.changeAccess(owner, { ...mount, revision: 2 })).rejects.toThrow(
    "TEAM_SKILL_UNAVAILABLE",
  );
});

it("requires current knowledge access even for snapshots taken before revocation", async () => {
  const { owner, member, role } = await fixture();
  await service.changeAccess(owner, role);
  const draft = await service.knowledge.create(owner, {
    title: "Support",
    source: "support.md",
    content: "Use the internal support queue.",
  });
  await service.knowledge.approve(owner, draft.id, {
    version: 1,
    expectedLatestVersion: 1,
    expectedReviewCount: 0,
  });
  const query = { environment: "test", asOf: new Date().toISOString() };
  expect((await service.knowledge.graph(member, query)).nodes[0]?.title).toBe("Support");
  await expect(service.knowledge.graph({ ...member, deviceId: "mobile" }, query)).rejects.toThrow();
  await service.changeAccess(owner, {
    kind: "grant",
    revision: 1,
    role: "product",
    capability: "knowledge",
    grant: "deny",
  });
  await expect(service.knowledge.graph(member, query)).rejects.toThrow("TEAM_ACCESS_DENIED");
  expect((await service.knowledge.graph(owner, query)).nodes).toHaveLength(1);
});
