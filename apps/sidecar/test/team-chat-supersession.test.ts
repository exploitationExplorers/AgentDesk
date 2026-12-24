import { randomUUID } from "node:crypto";
import { TeamDetail, TeamInboxPage, TeamMessage } from "@agentdesk/shared";
import { afterEach, expect, it } from "vite-plus/test";
import { openDatabase, type DbHandle } from "../src/db/client";
import { TeamService, type TeamActor } from "../src/services/team";
import { createTeamApp } from "../src/team-app";

let db: DbHandle;
afterEach(() => db.close());

async function setup() {
  db = openDatabase(":memory:");
  const service = new TeamService(db.db);
  const owner = await service.create({ name: "Corrections", goal: "Review", ownerName: "Lead" });
  const root = await service.authenticate(owner.token);
  const member = await service.join({ code: (await service.invite(root)).code, name: "Author" });
  const author = await service.authenticate(member.token);
  const pair = async (name: string) => {
    const session = await service.pair({ code: (await service.pairCode(author)).code, name });
    const actor = await service.authenticate(session.token);
    const scope = {
      roomId: actor.roomId,
      memberId: actor.memberId,
      connectionId: actor.connectionId!,
    };
    return { actor, scope, id: scope.connectionId, token: session.token };
  };
  const first = await pair("First");
  const second = await pair("Second");
  const send = (actor: TeamActor, ids: string[], content = "Initial brief") =>
    service.message(actor, {
      content,
      requestId: randomUUID(),
      mentionConnectionIds: ids,
    });
  const correct = (id: string, ids = [first.id]) => ({
    content: "Corrected brief",
    requestId: randomUUID(),
    mentionConnectionIds: ids,
    supersedesMessageId: id,
  });
  const app = createTeamApp(service, { adminKey: randomUUID() });
  const post = (path: string, body: unknown, token = first.token) =>
    app.request("/team-api/v1/" + path, {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  return { service, root, owner, author, first, second, send, correct, post };
}

it("replaces only the chosen recipient, survives reconnect and rejects both late reply endpoints", async () => {
  const { service, root, author, first, second, send, correct, post } = await setup();
  const old = await send(author, [first.id, second.id]);
  const claim = { ...first.scope, mode: "listen" };
  await service.chat.read(first.actor, claim);
  await service.chat.read(second.actor, { ...second.scope, mode: "listen" });
  const input = correct(old.id);
  let notifications = 0;
  const unsubscribe = service.chat.subscribe(root.roomId, () => notifications++);
  const current = await service.message(author, input);
  expect((await service.message(author, input)).id).toBe(current.id);
  expect(notifications).toBe(1);
  unsubscribe();
  await expect(service.message(author, { ...input, content: "reuse" })).rejects.toMatchObject({
    code: "CONFLICT",
  });
  const restarted = new TeamService(db.db);
  const detail = TeamDetail.parse(await restarted.detail(root));
  const prior = detail.messages.find((m) => m.id === old.id)!;
  expect(prior.content).toBe("Initial brief");
  expect(prior.deliveries).toMatchObject([
    { connectionId: first.id, status: "cancelled", supersededByMessageId: current.id },
    { connectionId: second.id, status: "running" },
  ]);
  expect(prior.deliveries![1]).not.toHaveProperty("supersededByMessageId");
  expect(
    await restarted.chat.progress(first.actor, { ...first.scope, messageId: old.id, failed: true }),
  ).toEqual({ active: false });
  expect(
    await restarted.chat.progress(second.actor, { ...second.scope, messageId: old.id }),
  ).toEqual({ active: true });
  const next = TeamInboxPage.parse(
    await restarted.chat.read(first.actor, { ...claim, after: old.seq }),
  );
  expect(next.messages).toMatchObject([{ id: current.id, supersedesMessageId: old.id }]);
  expect(JSON.stringify(next)).not.toContain(old.content);
  expect((await restarted.chat.read(first.actor, claim)).messages).toEqual([]);
  const sibling = await restarted.chat.read(second.actor, second.scope);
  expect(sibling.messages.map((m) => m.id)).toEqual([old.id]);
  expect(JSON.stringify(sibling)).not.toContain(current.id);
  for (const response of [
    await post("chat/reply", { ...first.scope, messageId: old.id, content: "late" }),
    await post("messages", { requestId: randomUUID(), content: "late", replyToId: old.id }),
  ]) {
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: { code: "CONFLICT", message: "TEAM_CHAT_SUPERSEDED" },
    });
  }
  // Old clients send no version or supersession fields.
  const answer = { ...second.scope, messageId: old.id, content: "still valid" };
  const accepted = await restarted.chat.reply(second.actor, answer);
  expect((await restarted.chat.reply(second.actor, answer)).id).toBe(accepted.id);
  const result = await restarted.chat.reply(first.actor, {
    ...first.scope,
    messageId: current.id,
    content: "new answer",
  });
  expect(result.replyToId).toBe(current.id);
  expect((await restarted.detail(root)).messages.filter((m) => m.content === "late")).toEqual([]);
});

it("keeps follow-ups independent, restricts corrections and never expands the selected recipients", async () => {
  const { service, root, author, first, second, send, correct } = await setup();
  const old = await send(root, [first.id]);
  const input = correct(old.id);
  for (const actor of [author, first.actor, { ...root, deviceId: randomUUID() }]) {
    await expect(service.message(actor, input)).rejects.toMatchObject({ code: "FORBIDDEN" });
  }
  const extra = await send(root, [first.id], "More context");
  await service.message(root, {
    requestId: randomUUID(),
    replyToId: old.id,
    content: "Another note",
  });
  for (const fields of [
    { mentionConnectionIds: [] },
    { mentionConnectionIds: [first.id, first.id] },
    { mentionConnectionIds: [first.id, second.id] },
    { mentionConnectionIds: [first.id, randomUUID()] },
    { broadcastAgents: true },
    { mentionIds: [author.memberId] },
    { replyToId: extra.id },
    { reviewConnectionId: second.id },
    { supersedesMessageId: randomUUID() },
  ])
    await expect(service.message(root, { ...input, ...fields })).rejects.toThrow();
  const page = await service.chat.read(first.actor, first.scope);
  expect(page.messages.map((m) => m.id)).toEqual([old.id, extra.id]);
  expect((await service.chat.read(second.actor, second.scope)).messages).toEqual([]);
  const accepted = await service.message(root, input);
  expect(accepted.deliveries).toMatchObject([{ connectionId: first.id, status: "queued" }]);
  await expect(service.message(root, correct(old.id))).rejects.toThrow("TEAM_CHAT_SUPERSEDED");
  await service.chat.cancel(root, { messageId: extra.id, connectionId: first.id });
  await expect(service.message(root, correct(extra.id))).rejects.toThrow("TEAM_CHAT_STOPPED");
  await expect(
    service.chat.reply(first.actor, { ...first.scope, messageId: extra.id, content: "late" }),
  ).rejects.toThrow("TEAM_CHAT_STOPPED");
});

it("allows an owner correction and a chain of replacements without replaying obsolete work", async () => {
  const { service, root, author, first, second, send, correct, owner, post } = await setup();
  const ids = [first.id, second.id];
  const initial = await send(author, ids);
  const update = correct(initial.id, ids);
  const response = await post("messages", update, owner.token);
  expect(response.status).toBe(201);
  const revision = TeamMessage.parse(await response.json());
  const latest = await service.message(root, {
    ...correct(revision.id, ids),
    content: "Latest only",
  });
  expect((await service.message(root, update)).id).toBe(revision.id);
  for (const agent of [first, second]) {
    const page = await service.chat.read(agent.actor, { ...agent.scope, mode: "listen" });
    expect(page.messages).toMatchObject([{ id: latest.id, supersedesMessageId: revision.id }]);
    expect(page.messages[0]?.context).toBeUndefined();
    for (const id of [initial.id, revision.id])
      await expect(
        service.chat.reply(agent.actor, { ...agent.scope, messageId: id, content: "late" }),
      ).rejects.toThrow("TEAM_CHAT_SUPERSEDED");
  }
});

it("commits exactly one competing correction per connection and rolls back mixed closed selections", async () => {
  const { service, root, first, second, send, correct } = await setup();
  const old = await send(root, [first.id, second.id]);
  const attempts = await Promise.allSettled([
    service.message(root, correct(old.id)),
    service.message(root, correct(old.id)),
  ]);
  expect(attempts.filter((item) => item.status === "fulfilled")).toHaveLength(1);
  expect(attempts.find((item) => item.status === "rejected")).toMatchObject({
    reason: { message: "TEAM_CHAT_SUPERSEDED" },
  });
  await expect(service.message(root, correct(old.id, [second.id, first.id]))).rejects.toThrow(
    "TEAM_CHAT_SUPERSEDED",
  );
  const next = await service.message(root, correct(old.id, [second.id]));
  const detail = await service.detail(root);
  expect(detail.messages.filter((m) => m.supersedesMessageId === old.id)).toHaveLength(2);
  expect(detail.messages.find((m) => m.id === old.id)?.deliveries?.[1]?.supersededByMessageId).toBe(
    next.id,
  );
});

it.each([true, false])(
  "serializes a correction against a final receipt (reply first: %s)",
  async (replyFirst) => {
    const { service, root, first, send, correct } = await setup();
    const old = await send(root, [first.id]);
    await service.chat.read(first.actor, { ...first.scope, mode: "listen" });
    const input = correct(old.id);
    const reply = () =>
      service.chat.reply(first.actor, { ...first.scope, messageId: old.id, content: "complete" });
    const change = () => service.message(root, input);
    const [winner, loser] = await Promise.allSettled(
      replyFirst ? [reply(), change()] : [change(), reply()],
    );
    expect(winner.status).toBe("fulfilled");
    expect(loser).toMatchObject({
      status: "rejected",
      reason: {
        code: "CONFLICT",
        message: replyFirst ? "TEAM_CHAT_DELIVERY_CLOSED" : "TEAM_CHAT_SUPERSEDED",
      },
    });
    const replay = await (replyFirst ? reply() : change());
    expect(winner).toMatchObject({ value: { id: replay.id } });
    const detail = await service.detail(root);
    expect(
      detail.messages.filter((m) => m.replyToId === old.id || m.supersedesMessageId === old.id),
    ).toHaveLength(1);
  },
);
