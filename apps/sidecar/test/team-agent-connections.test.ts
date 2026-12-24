import { randomUUID } from "node:crypto";
import { it, expect, afterEach } from "vite-plus/test";
import { openDatabase, type DbHandle } from "../src/db/client";
import { Collection } from "../src/db/collection";
import type { RoomRecord, TeamActor } from "../src/services/team-room-record";
import type { TeamCredential } from "../src/services/team-mobile-devices";
import { TeamService } from "../src/services/team";

let db: DbHandle;
afterEach(() => db.close());
async function setup() {
  db = openDatabase(":memory:");
  const service = new TeamService(db.db);
  const owner = await service.create({
    name: "Project",
    goal: "Test",
    ownerName: "Lead",
    repository: "https://example.com/project.git",
    baseRevision: "a".repeat(40),
  });
  const root = await service.authenticate(owner.token);
  const member = await service.join({
    code: (await service.invite(root)).code,
    name: "Contributor",
  });
  const human = await service.authenticate(member.token);
  const first = await service.pairCode(human);
  const second = await service.pairCode(human);
  const codex = await service.pair({ code: first.code, name: "Codex" });
  const left = await service.authenticate(codex.token);
  const add = async () =>
    service.authenticate((await service.pair({ code: second.code, name: "Another Agent" })).token);
  const task = async () => {
    const created = await service.createTask(root, {
      assigneeId: human.memberId,
      title: "Change",
      instructions: "Review",
      acceptance: ["Pass"],
    });
    await service.control(human, created.id, { action: "accept" });
    return created.id;
  };
  return { service, root, human, left, add, task, codex };
}
const scope = ({ roomId, memberId, connectionId }: TeamActor) => ({
  roomId,
  memberId,
  connectionId,
});
it("keeps leases, credentials and revocations separate across sibling connections", async () => {
  const { service, root, human, left, add, task, codex } = await setup();
  const first = await task();
  const claim = await service.claim(left);
  const right = await add();
  const next = await task();
  const other = await service.claim(right);
  expect(other?.task.id).toBe(next);
  const progress = { lease: claim?.lease, progress: "running" };
  await expect(service.progress(right, first, progress)).rejects.toThrow();
  await expect(service.connections.revoke(right, left.connectionId!)).rejects.toThrow();
  await service.connections.revoke(human, right.connectionId!);
  await expect(service.claim(right)).rejects.toThrow();
  await service.progress(left, first, progress);
  expect((await service.detail(root)).tasks.map((entry) => entry.status)).toEqual([
    "running",
    "blocked",
  ]);
  await service.revoke(root, human.memberId);
  await expect(service.authenticate(codex.token)).rejects.toThrow();
});
it("supports operations members without granting runner access and snapshots recipients", async () => {
  const { service, root, human, left, add } = await setup();
  await service.changeAccess(root, {
    kind: "role",
    memberId: human.memberId,
    role: "operations",
    revision: 0,
  });
  const send = (target: object) =>
    service.message(root, { requestId: randomUUID(), content: "Please check", ...target });
  await send({ broadcastAgents: true });
  const right = await add();
  await expect(service.claim(right)).rejects.toThrow();
  await expect(
    service.message(right, { requestId: randomUUID(), content: "No", broadcastAgents: true }),
  ).rejects.toThrow();
  const direct = await send({ mentionConnectionIds: [left.connectionId] });
  const both = await send({ mentionIds: [human.memberId] });
  const read = async (actor: TeamActor) =>
    (await service.chat.read(actor, scope(actor))).messages.map((item) => item.id);
  expect(await read(right)).toEqual([both.id]);
  await expect(
    service.chat.reply(right, { ...scope(right), messageId: direct.id, content: "No" }),
  ).rejects.toThrow();
  await expect(send({ mentionConnectionIds: [randomUUID()] })).rejects.toThrow();
  await expect(service.chat.read(left, scope(right))).rejects.toThrow();
  const reply = async (actor: TeamActor) =>
    service.chat.reply(actor, { ...scope(actor), messageId: both.id, content: "Ready" });
  const original = await reply(left);
  expect(await read(right)).toEqual([both.id]);
  expect((await reply(right)).id).not.toBe(original.id);
  expect((await reply(left)).id).toBe(original.id);
  const quote = await send({ replyToId: original.id });
  expect(await read(left)).toContain(quote.id);
  expect(await read(right)).toEqual([]);
});
it("keeps a legacy worker running through the first extra pairing", async () => {
  const { service, left, task, codex, add, human } = await setup();
  const id = await task();
  const claim = await service.claim(left);
  const rooms = new Collection<RoomRecord>(db.db, "team_rooms");
  const room = rooms.get(left.roomId)!;
  delete room.members.find((entry) => entry.id === left.memberId)!.connections;
  delete room.tasks[0]!.runnerConnectionId;
  rooms.put(room);
  const credentials = new Collection<TeamCredential>(db.db, "team_credentials");
  const credential = credentials.get(left.credentialId!)!;
  delete credential.connectionId;
  credentials.put(credential);
  const restored = new TeamService(db.db);
  const legacy = await restored.authenticate(codex.token);
  await add();
  await restored.progress(legacy, id, { lease: claim?.lease, progress: "still running" });
  expect((await restored.detail(human)).me.connections).toHaveLength(2);
});

it("stops only the chosen recipient, survives restart and rejects both late reply paths", async () => {
  const { service, root, human, left, add } = await setup();
  const right = await add();
  const post = await service.message(root, {
    content: "Check the draft",
    requestId: randomUUID(),
    broadcastAgents: true,
  });
  const control = { messageId: post.id, connectionId: left.connectionId };
  const progress = { ...scope(left), messageId: post.id };
  expect(post.deliveries?.map((item) => item.status)).toEqual(["queued", "queued"]);
  await expect(service.chat.cancel(human, control)).rejects.toThrow();
  await expect(service.chat.cancel(left, control)).rejects.toThrow();
  await expect(service.chat.cancel({ ...root, deviceId: randomUUID() }, control)).rejects.toThrow();
  await expect(
    service.chat.cancel(root, { ...control, messageId: randomUUID() }),
  ).rejects.toThrow();
  await expect(service.chat.progress(left, progress)).rejects.toThrow();
  const claim = () => service.chat.read(left, { ...scope(left), mode: "listen" });
  expect((await Promise.all([claim(), claim()])).flatMap((page) => page.messages)).toHaveLength(1);
  expect(await service.chat.progress(left, progress)).toEqual({ active: true });
  expect(
    (await service.detail(root)).messages.at(-1)?.deliveries?.map((item) => item.status),
  ).toEqual(["running", "queued"]);
  await service.chat.cancel(root, control);
  const restored = new TeamService(db.db);
  await restored.chat.cancel(root, control);
  expect(await restored.chat.progress(left, progress)).toEqual({ active: false });
  expect((await restored.chat.read(left, scope(left))).messages).toHaveLength(0);
  await expect(restored.chat.reply(left, { ...progress, content: "late" })).rejects.toThrow();
  await expect(
    restored.message(left, { replyToId: post.id, content: "late", requestId: randomUUID() }),
  ).rejects.toThrow();
  await restored.chat.reply(right, { ...scope(right), messageId: post.id, content: "done" });
  await expect(
    restored.chat.cancel(root, { ...control, connectionId: right.connectionId }),
  ).rejects.toThrow();
  expect(
    (await restored.detail(root)).messages
      .find((item) => item.id === post.id)
      ?.deliveries?.map((item) => item.status),
  ).toEqual(["cancelled", "replied"]);
});
it("keeps failed work for manual recovery without automatic replay", async () => {
  const { service, human, left } = await setup();
  const post = await service.message(human, {
    content: "Review",
    requestId: randomUUID(),
    broadcastAgents: true,
  });
  const input = { ...scope(left), mode: "listen" };
  await service.chat.read(left, input);
  await service.chat.progress(left, { ...scope(left), messageId: post.id, failed: true });
  expect((await service.detail(human)).messages.at(-1)?.deliveries?.[0]?.status).toBe("failed");
  expect((await service.chat.read(left, input)).messages).toHaveLength(0);
  expect((await service.chat.read(left, scope(left))).messages).toHaveLength(1);
  await service.chat.cancel(human, { messageId: post.id, connectionId: left.connectionId });
  expect((await service.chat.read(left, scope(left))).messages).toHaveLength(0);
});

it("routes one review after the primary reply and lets the initiating member stop it", async () => {
  const { service, human, left, add, root } = await setup();
  const right = await add();
  const original = await service.message(human, {
    requestId: randomUUID(),
    content: "Check the draft\npassword=synthetic-value",
    mentionConnectionIds: [left.connectionId],
    reviewConnectionId: right.connectionId,
  });
  expect((await service.chat.read(right, scope(right))).messages).toEqual([]);
  const reply = {
    ...scope(left),
    messageId: original.id,
    content: "Here is my draft",
    handoffConnectionId: randomUUID(),
  };
  const draft = await service.chat.reply(left, reply);
  expect(draft.mentionConnectionIds).toEqual([right.connectionId]);
  expect((await service.chat.reply(left, reply)).id).toBe(draft.id);
  await expect(
    service.message(left, {
      requestId: randomUUID(),
      replyToId: original.id,
      content: "Another draft",
    }),
  ).rejects.toThrow();
  const restored = new TeamService(db.db);
  const page = await restored.chat.read(right, { ...scope(right), mode: "listen" });
  expect(page.messages).toHaveLength(1);
  expect(page.messages[0]).toMatchObject({
    content: reply.content,
    originalRequest: { content: expect.stringContaining("Check the draft"), truncated: false },
  });
  expect(JSON.stringify(page)).not.toContain("synthetic-value");
  expect((await restored.chat.read(right, { ...scope(right), mode: "listen" })).messages).toEqual(
    [],
  );
  const control = { messageId: draft.id, connectionId: right.connectionId };
  await restored.chat.cancel(human, control);
  expect((await restored.chat.read(right, scope(right))).messages).toEqual([]);
  await expect(
    restored.chat.reply(right, { ...scope(right), messageId: draft.id, content: "Late" }),
  ).rejects.toThrow();
  expect(
    (await restored.detail(root)).messages.find((entry) => entry.id === draft.id)?.deliveries?.[0]
      ?.status,
  ).toBe("cancelled");
});

it("does not convert a local handoff or an arbitrary quote into access to the original", async () => {
  const { service, human, left, add, root } = await setup();
  const right = await add();
  const send = (extras: object) =>
    service.message(human, {
      requestId: randomUUID(),
      content: "Only the primary should receive this",
      mentionConnectionIds: [left.connectionId],
      ...extras,
    });
  for (const invalid of [
    { reviewConnectionId: left.connectionId },
    { reviewConnectionId: randomUUID() },
    { reviewConnectionId: right.connectionId, broadcastAgents: true },
    { reviewConnectionId: right.connectionId, mentionIds: [root.memberId] },
    { reviewConnectionId: right.connectionId, mentionConnectionIds: [] },
  ])
    await expect(send(invalid)).rejects.toThrow();
  const source = await send({});
  await service.chat.reply(left, {
    ...scope(left),
    messageId: source.id,
    content: "Summary",
    handoffConnectionId: right.connectionId,
  });
  await send({
    content: "See above",
    mentionConnectionIds: [right.connectionId],
    replyToId: source.id,
  });
  const inbox = await service.chat.read(right, scope(right));
  expect(inbox.messages.map((message) => message.content)).toEqual(["Summary", "See above"]);
  expect(JSON.stringify(inbox)).not.toContain(source.content);
});

it("keeps a completed draft without forwarding it to a replacement reviewer", async () => {
  const { service, human, left, add } = await setup();
  const right = await add();
  const source = await service.message(human, {
    requestId: randomUUID(),
    content: "Review",
    mentionConnectionIds: [left.connectionId],
    reviewConnectionId: right.connectionId,
  });
  const code = await service.pairCode(human, { replaceConnectionId: right.connectionId });
  const replacement = await service.authenticate(
    (await service.pair({ code: code.code, name: "New" })).token,
  );
  const draft = await service.chat.reply(left, {
    ...scope(left),
    messageId: source.id,
    content: "Draft",
    handoffConnectionId: replacement.connectionId,
  });
  expect(draft.deliveries).toBeUndefined();
  expect((await service.chat.read(replacement, scope(replacement))).messages).toEqual([]);
});

it("limits advisory reviews to the selected independent agent and the submitted revision", async () => {
  const { service, root, human, left, add, task } = await setup();
  const reviewer = await add();
  const id = await task();
  const delivery = {
    revision: "d".repeat(40),
    summary: "Done",
    checks: [{ name: "unit", exitCode: 0 }],
  };
  const request = {
    requestId: randomUUID(),
    connectionId: reviewer.connectionId,
    attempt: 1,
    revision: delivery.revision,
    content: "Review edge cases",
  };
  const opinion = (changes = {}) =>
    service.chat.requestOpinion(root, id, { ...request, ...changes });
  const submit = async () => {
    const claim = await service.claim(left);
    await service.submit(left, id, { lease: claim!.lease, delivery });
  };
  await expect(opinion()).rejects.toThrow();
  await submit();
  await expect(service.chat.requestOpinion(human, id, request)).rejects.toThrow();
  await expect(service.chat.requestOpinion(left, id, request)).rejects.toThrow();
  await expect(opinion({ connectionId: left.connectionId })).rejects.toThrow();
  await expect(opinion({ revision: "e".repeat(40) })).rejects.toThrow();
  const sent = await opinion();
  expect((await opinion()).id).toBe(sent.id);
  await expect(opinion({ requestId: randomUUID() })).rejects.toThrow(
    "TEAM_DELIVERY_REVIEW_PENDING",
  );
  const inbox = () => service.chat.read(reviewer, { ...scope(reviewer), mode: "listen" });
  expect((await inbox()).messages.map((item) => item.id)).toEqual([sent.id]);
  await expect(
    service.message(left, { requestId: randomUUID(), replyToId: sent.id, content: "Reviewed" }),
  ).rejects.toThrow();
  const reply = await service.chat.reply(reviewer, {
    ...scope(reviewer),
    messageId: sent.id,
    content: "Check narrow screens",
    handoffConnectionId: left.connectionId,
  });
  expect(reply.mentionConnectionIds).toBeUndefined();
  expect((await service.chat.read(left, scope(left))).messages).toHaveLength(0);
  expect((await service.detail(root)).tasks[0]?.status).toBe("submitted");
  const pending = await opinion({ requestId: randomUUID() });
  await inbox();
  await service.review(root, id, { action: "revise", note: "Check narrow screens" });
  await expect(
    service.chat.reply(reviewer, { ...scope(reviewer), messageId: pending.id, content: "Late" }),
  ).rejects.toThrow();
  await service.control(human, id, { action: "accept" });
  await submit();
  await expect(opinion()).rejects.toThrow();
  await expect(opinion({ attempt: 2 })).rejects.toThrow();
  expect((await opinion({ attempt: 2, requestId: randomUUID() })).deliveryReview?.attempt).toBe(2);
});

it("does not guess the executor for an unpinned historical submission", async () => {
  const { service, root, left, add, task } = await setup();
  const reviewer = await add();
  const id = await task();
  const claim = await service.claim(left);
  const revision = "f".repeat(40);
  await service.submit(left, id, {
    lease: claim!.lease,
    delivery: { revision, summary: "Done", checks: [{ name: "unit", exitCode: 0 }] },
  });
  const rooms = new Collection<RoomRecord>(db.db, "team_rooms");
  const room = rooms.get(left.roomId)!;
  delete room.tasks[0]!.runnerConnectionId;
  rooms.put(room);
  await expect(
    service.chat.requestOpinion(root, id, {
      requestId: randomUUID(),
      connectionId: reviewer.connectionId,
      attempt: 1,
      revision,
      content: "Review the delivery",
    }),
  ).rejects.toThrow("TEAM_DELIVERY_REVIEW_UNAVAILABLE");
  expect((await service.chat.read(reviewer, scope(reviewer))).messages).toEqual([]);
});

it("reserves a pinned diff only for its reviewer and rejects stale or ordinary replies", async () => {
  const { service, root, human, left, add, task } = await setup();
  const reviewer = await add();
  const id = await task();
  const claim = await service.claim(left);
  const revision = "d".repeat(40);
  await service.submit(left, id, {
    lease: claim!.lease,
    delivery: {
      revision,
      summary: "Not part of the review",
      checks: [{ name: "unit", exitCode: 0 }],
    },
  });
  const input = {
    connectionId: reviewer.connectionId,
    requestId: randomUUID(),
    content: "Check formatting",
    attempt: 1,
    revision,
    reviewDiff: true,
  };
  const request = await service.chat.requestOpinion(root, id, input);
  await expect(
    service.message(root, {
      requestId: randomUUID(),
      content: "Replace this pinned diff",
      mentionConnectionIds: [reviewer.connectionId],
      supersedesMessageId: request.id,
    }),
  ).rejects.toThrow("TEAM_CHAT_INVALID_SUPERSESSION");
  const args = { ...scope(reviewer), messageId: request.id };
  const claimReview = () => service.chat.reviewDiff(reviewer, { ...args, start: true });
  const report = { attempt: 1, baseRevision: claim!.task.baseRevision, revision, files: 2 };
  const answer = { ...args, content: "Check missing inputs", reviewedDiff: report };
  await expect(
    service.chat.requestOpinion(root, id, { ...input, reviewDiff: undefined }),
  ).rejects.toThrow();
  for (const mode of ["mcp", "listen"])
    expect((await service.chat.read(reviewer, { ...scope(reviewer), mode })).messages).toEqual([]);
  await expect(service.chat.reviewDiff(left, { ...args, ...scope(left) })).rejects.toThrow();
  await expect(service.chat.reviewDiff(human, args)).rejects.toThrow();
  await expect(service.chat.reply(reviewer, answer)).rejects.toThrow();
  const preview = await service.chat.reviewDiff(reviewer, args);
  expect(preview).toMatchObject({ ...args, revision, baseRevision: report.baseRevision });
  expect(JSON.stringify(preview)).not.toContain("Not part of the review");
  const reservations = await Promise.allSettled([claimReview(), claimReview()]);
  expect(reservations.filter((item) => item.status === "fulfilled")).toHaveLength(1);
  await expect(
    service.chat.reply(reviewer, { ...answer, reviewedDiff: undefined }),
  ).rejects.toThrow();
  await expect(
    service.message(reviewer, {
      requestId: randomUUID(),
      replyToId: request.id,
      content: "Looks good",
    }),
  ).rejects.toThrow();
  await expect(
    service.chat.reply(reviewer, { ...answer, reviewedDiff: { ...report, attempt: 2 } }),
  ).rejects.toThrow();
  await expect(
    service.chat.reply(reviewer, {
      ...answer,
      reviewedDiff: { ...report, baseRevision: "c".repeat(40) },
    }),
  ).rejects.toThrow();
  const reply = await service.chat.reply(reviewer, answer);
  expect(reply.reviewedDiff).toEqual(report);
  expect((await service.chat.reply(reviewer, answer)).id).toBe(reply.id);
  await expect(
    service.chat.reply(reviewer, { ...answer, reviewedDiff: { ...report, files: 3 } }),
  ).rejects.toThrow();
  const followUp = await service.chat.requestOpinion(root, id, {
    ...input,
    requestId: randomUUID(),
  });
  const next = { ...args, messageId: followUp.id };
  await service.chat.reviewDiff(reviewer, { ...next, start: true });
  const correction = {
    action: "revise",
    note: "Need regression coverage",
    evidenceMessageId: reply.id,
    expectedDelivery: { attempt: 1, revision },
  };
  for (const change of [
    { action: "approve" },
    { action: "cancel" },
    { expectedDelivery: undefined },
    { evidenceMessageId: request.id },
    { evidenceMessageId: randomUUID() },
  ])
    await expect(service.review(root, id, { ...correction, ...change })).rejects.toThrow(
      "TEAM_REVIEW_EVIDENCE_UNAVAILABLE",
    );
  // A different task can use both the same commit and the same attempt number.
  const sibling = await task();
  const siblingClaim = await service.claim(left);
  await service.submit(left, sibling, {
    lease: siblingClaim!.lease,
    delivery: { revision, summary: "Sibling", checks: [{ name: "unit", exitCode: 0 }] },
  });
  await expect(service.review(root, sibling, correction)).rejects.toThrow(
    "TEAM_REVIEW_EVIDENCE_UNAVAILABLE",
  );
  const corrected = await service.review(root, id, correction);
  expect(corrected.review).toBe(correction.note);
  const audit = (await service.detail(root)).messages.at(-1);
  expect(audit).toMatchObject({ authorKind: "system", replyToId: reply.id });
  expect(audit?.content).not.toContain(answer.content);
  expect(await service.chat.progress(reviewer, next)).toEqual({ active: false });
  await expect(service.chat.reply(reviewer, { ...answer, ...next })).rejects.toThrow();
});

for (const phase of ["queued", "running"]) {
  it(`permanently closes a ${phase} diff request when the reviewer loses code access`, async () => {
    const { service, root, human, left, add, task } = await setup();
    const reviewer = await add();
    const id = await task();
    const claim = await service.claim(left);
    const revision = "f".repeat(40);
    await service.submit(left, id, {
      lease: claim!.lease,
      delivery: { revision, summary: "Ready", checks: [{ name: "unit", exitCode: 0 }] },
    });
    const request = () =>
      service.chat.requestOpinion(root, id, {
        connectionId: reviewer.connectionId,
        requestId: randomUUID(),
        content: "Review the submitted change",
        attempt: 1,
        revision,
        reviewDiff: true,
      });
    const original = await request();
    const scopeForReview = { ...scope(reviewer), messageId: original.id };
    if (phase === "running")
      await service.chat.reviewDiff(reviewer, { ...scopeForReview, start: true });
    const chat = await service.message(root, {
      requestId: randomUUID(),
      content: "Schedule a meeting",
      mentionConnectionIds: [reviewer.connectionId],
    });
    const roleChange = { kind: "role", memberId: human.memberId };
    await service.changeAccess(root, { ...roleChange, revision: 0, role: "operations" });
    await expect(request()).rejects.toThrow("TEAM_CHAT_REVIEW_DENIED");
    await service.changeAccess(root, { ...roleChange, revision: 1, role: "engineering" });
    const { messages } = await service.detail(root);
    expect(messages.find((message) => message.id === original.id)?.deliveries?.[0]?.status).toBe(
      "cancelled",
    );
    expect(messages.find((message) => message.id === chat.id)?.deliveries?.[0]?.status).toBe(
      "queued",
    );
    await expect(service.chat.reviewDiff(reviewer, scopeForReview)).rejects.toThrow();
    await expect(
      service.chat.reply(reviewer, {
        ...scopeForReview,
        content: "Late",
        reviewedDiff: { attempt: 1, baseRevision: claim!.task.baseRevision, revision, files: 1 },
      }),
    ).rejects.toThrow();
    expect((await request()).id).not.toBe(original.id);
  });
}
