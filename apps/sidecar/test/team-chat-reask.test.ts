import { randomUUID } from "node:crypto";
import {
  TeamChatListenerResult,
  TeamChatReaskHeader,
  TeamChatReaskReceipt,
  TeamChatRecallReport,
  TeamInboxPage,
  TeamMessage,
} from "@agentdesk/shared";
import { expect, it } from "vite-plus/test";
import { sopChatFixture, json, question } from "./fixtures/team-sop-lesson";

const path = "/chat/recall/reask";
const changes = "/memory/experience/changes";
const content = "预检球杆时需要复核重量，单位使用盎司。";
async function setup() {
  const f = await sopChatFixture();
  const lesson = await f.read(f.approval);
  const agent = await f.pair(f.actor);
  await agent.enable();
  const source = await f.post({ mentionConnectionIds: [agent.id] });
  await agent.inbox();
  const reply = TeamMessage.parse(await json(await agent.reply(source.id)));
  const roomId = f.actor.roomId;
  const input = {
    roomId,
    messageId: source.id,
    connectionId: agent.id,
    entryId: lesson.entryId!,
    version: 1,
    expectedVersion: 2,
  };
  const { scope, token } = agent;
  const listenerId = TeamChatListenerResult.parse(
    await json(await f.request("/chat/listener", { ...scope, action: "start" }, token)),
  ).listenerId;
  const poll = async () =>
    TeamInboxPage.parse(
      await json(
        await f.request(
          "/chat/inbox",
          { ...scope, mode: "listen", listenerId, after: 0 },
          token,
          true,
        ),
      ),
    );
  await poll();
  const correct = async (version: number) => {
    const draft = {
      roomId,
      entryId: input.entryId,
      expectedVersion: version,
      expectedSequence: (version - 1) * 2,
      reason: "Check weight",
    };
    await json(
      await f.request(
        changes,
        {
          ...draft,
          action: "propose",
          content: version === 1 ? content : "第三版核对长度。",
          requestId: randomUUID(),
        },
        f.member.token,
      ),
    );
    await json(
      await f.request(changes, {
        ...draft,
        expectedSequence: draft.expectedSequence + 1,
        action: "approve",
        requestId: randomUUID(),
      }),
    );
  };
  const send = (fields: object = {}, auth?: string) =>
    f.request(path, { ...input, ...fields }, auth);
  const submit = async (fields: object = {}) => {
    const res = await send(fields);
    expect(res.headers.get("cache-control")).toContain("no-store");
    return TeamChatReaskReceipt.parse(await json(res));
  };
  const report = async (auth?: string, enhanced = true) =>
    TeamChatRecallReport.parse(
      await json(
        await f.request(
          "/memory/experience/chat",
          undefined,
          auth,
          false,
          false,
          enhanced ? { [TeamChatReaskHeader]: "1" } : {},
        ),
      ),
    );
  return { ...f, agent, source, reply, listenerId, correct, send, submit, report, input, poll };
}

it("pins the selected lesson exactly once across concurrent confirms, replay and restart", async () => {
  const f = await setup();
  expect((await f.send()).status).toBe(409);
  await f.correct(1);
  expect((await f.report()).uses[0]?.canReask).toBe(true);
  const [a, b] = await Promise.all([f.submit(), f.submit()]);
  expect(a).toEqual(b);
  expect(a).toEqual({ ...f.input, questionId: expect.any(String) });
  expect((await f.messages()).filter((m) => m.content === question)).toHaveLength(2);
  f.restart();
  expect(await f.submit()).toEqual(a);
  const page = await f.poll();
  expect(page.messages).toHaveLength(1);
  expect(page.messages[0]).toMatchObject({
    id: a.questionId,
    content: question,
    knowledge: { mode: "summary", items: [{ version: 2, excerpt: content }] },
  });
  expect(JSON.stringify(page)).not.toContain(f.reply.content);
  expect(page.messages[0]?.context).toBeUndefined();
  const answered = TeamMessage.parse(await json(await f.agent.reply(a.questionId)));
  expect(answered.deliveries?.length ?? 0).toBe(0);
  expect((await f.poll()).messages).toHaveLength(0);
  expect(await f.submit()).toEqual(a);
  const report = await f.report();
  expect(report.uses).toHaveLength(2);
  expect(report.uses[1]).toMatchObject({
    reaskOf: f.source.id,
    replyId: answered.id,
    canReask: false,
  });
  expect((await f.report(f.member.token)).uses).toEqual([]);
  const legacy = await f.report(undefined, false);
  expect(JSON.stringify(legacy)).not.toMatch(/reaskOf|canReask/);
  await f.correct(2);
  expect((await f.send({ messageId: a.questionId, version: 2, expectedVersion: 3 })).status).toBe(
    409,
  );
  expect((await f.send()).status).toBe(409);
  expect((await f.submit({ expectedVersion: 3 })).questionId).not.toBe(a.questionId);
});

it("rejects substitutions, unrelated replies, forged prompts and non-owner clients without a write", async () => {
  const f = await setup();
  await f.correct(1);
  const before = await f.messages();
  for (const field of [
    "content",
    "broadcastAgents",
    "replyToId",
    "mentionConnectionIds",
    "requestId",
  ]) {
    expect((await f.send({ [field]: randomUUID() })).status).toBe(400);
  }
  for (const field of ["messageId", "entryId", "connectionId"])
    expect((await f.send({ [field]: randomUUID() })).status).toBe(409);
  expect((await f.send({ messageId: f.reply.id })).status).toBe(409);
  expect((await f.send({ expectedVersion: 3 })).status).toBe(409);
  expect((await f.send({ version: 2 })).status).toBe(409);
  expect((await f.send({ roomId: randomUUID() })).status).toBe(403);
  for (const token of [f.member.token, f.agent.token])
    expect((await f.send({}, token)).status).toBe(403);
  expect(await f.messages()).toEqual(before);
});
it("requires an active listener and never restores a stale grant", async () => {
  const f = await setup();
  await f.correct(1);
  await json(
    await f.request(
      "/chat/listener",
      { ...f.agent.scope, action: "stop", listenerId: f.listenerId },
      f.agent.token,
    ),
  );
  expect((await f.send()).status).toBe(409);
  expect((await f.report()).uses[0]?.canReask).toBe(false);
});
for (const action of ["revoke", "withdraw", "correct"]) {
  it("cancels running reasks on " + action + " and rejects late replies", async () => {
    const f = await setup();
    await f.correct(1);
    const { questionId } = await f.submit();
    await f.poll();
    expect(await f.agent.progress(questionId)).toEqual({ active: true });
    if (action === "revoke") {
      await f.agent.enable(false, 1);
      await f.agent.enable(true, 2);
    } else if (action === "correct") await f.correct(2);
    else
      await json(
        await f.request(changes, {
          action: "withdraw",
          roomId: f.input.roomId,
          entryId: f.input.entryId,
          expectedVersion: 2,
          expectedSequence: 2,
          requestId: randomUUID(),
          reason: "No longer valid",
        }),
      );
    expect(await f.agent.progress(questionId)).toEqual({ active: false });
    expect((await f.agent.reply(questionId)).status).toBe(409);
    expect((await f.send()).status).toBe(409);
    expect((await f.report()).uses[1]?.status).toBe("cancelled");
  });
}

it("keeps a reask on the original entry when a newer signed inspection has the same title", async () => {
  const f = await setup();
  await f.correct(1);
  const next = await f.inspectArchive();
  const other = await next.read(await next.sign());
  expect(other.entryId).not.toBe(f.input.entryId);
  const fresh = await f.post({ mentionConnectionIds: [f.agent.id] });
  const updated = await f.submit();
  const report = await f.report();
  expect(report.uses.find((u) => u.messageId === fresh.id)).toMatchObject({
    entryId: other.entryId,
    version: 1,
  });
  expect(report.uses.find((u) => u.messageId === updated.questionId)).toMatchObject({
    entryId: f.input.entryId,
    version: 2,
    reaskOf: f.source.id,
  });
  expect((await f.send({ entryId: other.entryId })).status).toBe(409);
});
