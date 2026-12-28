import { randomUUID } from "node:crypto";
import {
  TeamProjectTodos,
  TeamChatListenerResult,
  TeamChatReaskHeader,
  TeamChatReaskReceipt,
  TeamChatReaskReviewReceipt,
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

const resolved = { outcome: "resolved" };
const unresolved = { outcome: "unresolved", reason: "missingCheck" };
async function reviewFixture() {
  const f = await setup();
  await f.correct(1);
  const receipt = await f.submit();
  const { questionId } = receipt;
  await f.poll();
  const complete = async () => TeamMessage.parse(await json(await f.agent.reply(questionId)));
  const review = (fields: object, token?: string) =>
    f.request(path + "/review", { ...receipt, decision: resolved, ...fields }, token);
  const detail = async (token?: string) =>
    TeamChatRecallReport.parse(
      await json(
        await f.request("/memory/experience/chat", undefined, token, false, false, {
          [TeamChatReaskHeader]: "2",
        }),
      ),
    );
  const state = async () => (await detail()).uses.find((u) => u.messageId === questionId)?.review;
  return { ...f, review, complete, detail, state, receipt };
}

it("records one owner decision across concurrent reviews and restart without dispatch or memory writes", async () => {
  const f = await reviewFixture();
  expect(await f.state()).toBeUndefined();
  expect((await f.review({ replyId: f.reply.id })).status).toBe(409);
  const { id: replyId } = await f.complete();
  expect(await f.state()).toEqual({ state: "pending" });
  const before = await f.messages();
  const entries = await f.read();
  const submit = async () => {
    const res = await f.review({ replyId, decision: unresolved });
    expect(res.headers.get("cache-control")).toContain("no-store");
    return TeamChatReaskReviewReceipt.parse(await json(res));
  };
  const [first, ...others] = await Promise.all(Array.from({ length: 5 }, submit));
  expect(first).toMatchObject({
    ...f.receipt,
    replyId,
    decision: unresolved,
    reviewerId: f.actor.memberId,
  });
  for (const receipt of others) expect(receipt).toEqual(first);
  f.restart();
  expect(await submit()).toEqual(first);
  expect(await f.state()).toEqual({ state: "recorded", receipt: first });
  expect((await f.review({ replyId })).status).toBe(409);
  expect(
    (await f.review({ replyId, decision: { ...unresolved, reason: "wrongUnit" } })).status,
  ).toBe(409);
  expect(await f.messages()).toEqual(before);
  expect(await f.read()).toEqual(entries);
  expect((await f.poll()).messages).toEqual([]);
  expect((await f.detail(f.member.token)).uses).toEqual([]);
  expect(JSON.stringify(await f.report())).not.toContain('"review"');
  expect(JSON.stringify(await f.report(undefined, false))).not.toContain('"review"');
  expect(JSON.stringify(await f.detail())).not.toContain(f.reply.content);
});

it("rejects wrong evidence, forged outcomes, non-owner reviews and conflicting concurrent writes", async () => {
  const f = await reviewFixture();
  const { id: replyId } = await f.complete();
  for (const token of [f.agent.token, f.member.token])
    expect((await f.review({ replyId }, token)).status).toBe(403);
  expect((await f.review({ replyId, roomId: randomUUID() })).status).toBe(403);
  for (const change of [
    { replyId: f.reply.id },
    { messageId: f.receipt.questionId },
    { questionId: f.source.id },
    { entryId: randomUUID() },
    { connectionId: randomUUID() },
    { version: 2 },
    { expectedVersion: 3 },
  ]) {
    expect((await f.review({ replyId, ...change })).status).toBe(409);
  }
  for (const decision of [
    { outcome: "unresolved" },
    { ...resolved, reason: "wrongUnit" },
    { ...unresolved, reason: "raw answer" },
    { outcome: "pending" },
  ])
    expect((await f.review({ replyId, decision })).status).toBe(400);
  expect((await f.review({ replyId, reviewerId: f.actor.memberId })).status).toBe(400);
  expect(await f.state()).toEqual({ state: "pending" });
  const results = await Promise.all(
    [resolved, unresolved].map((decision) => f.review({ replyId, decision })),
  );
  expect(results.map((x) => x.status).sort()).toEqual([200, 409]);
  expect(await f.state()).toEqual({
    state: "recorded",
    receipt: await results.find((x) => x.ok)?.json(),
  });
});

it("keeps V2 review historical and requires an independent verdict for V3", async () => {
  const f = await reviewFixture();
  const { id: replyId } = await f.complete();
  const receipt = await json(await f.review({ replyId }));
  await f.correct(2);
  expect(await f.state()).toEqual({ state: "history", receipt });
  expect((await f.review({ replyId })).status).toBe(409);
  const next = await f.submit({ expectedVersion: 3 });
  await f.poll();
  const answer = TeamMessage.parse(await json(await f.agent.reply(next.questionId)));
  const nextState = async () =>
    (await f.detail()).uses.find((u) => u.messageId === next.questionId)?.review;
  expect(await nextState()).toEqual({ state: "pending" });
  expect((await f.review({ ...next, replyId })).status).toBe(409);
  const other = await json(await f.review({ ...next, replyId: answer.id, decision: unresolved }));
  expect(await nextState()).toEqual({ state: "recorded", receipt: other });
  expect(await f.state()).toEqual({ state: "history", receipt });
});

it("hides previous decisions and blocks replay after grant revocation and reauthorization", async () => {
  const f = await reviewFixture();
  const { id: replyId } = await f.complete();
  await json(await f.review({ replyId, decision: unresolved }));
  await f.agent.enable(false, 1);
  expect(await f.state()).toEqual({ state: "locked" });
  expect((await f.review({ replyId, decision: unresolved })).status).toBe(409);
  await f.agent.enable(true, 2);
  expect(await f.state()).toEqual({ state: "locked" });
  expect((await f.review({ replyId })).status).toBe(409);
  expect(JSON.stringify(await f.detail())).not.toContain("missingCheck");
});

it("prevents late review after withdrawal", async () => {
  const f = await reviewFixture();
  const { id: replyId } = await f.complete();
  await json(
    await f.request(changes, {
      action: "withdraw",
      roomId: f.input.roomId,
      entryId: f.input.entryId,
      expectedVersion: 2,
      expectedSequence: 2,
      requestId: randomUUID(),
      reason: "Superseded inspection",
    }),
  );
  expect(await f.state()).toEqual({ state: "history" });
  expect((await f.review({ replyId })).status).toBe(409);
});

it("shows only current actionable reasks in the project inbox without private verdict data", async () => {
  const f = await reviewFixture();
  const read = async () => TeamProjectTodos.parse(await json(await f.request("/project-todos")));
  expect((await read()).items).toEqual([]);
  const { id: replyId } = await f.complete();
  expect((await read()).items).toMatchObject([
    { source: "reply", group: "review", id: replyId, version: 2 },
  ]);
  await json(await f.review({ replyId, decision: unresolved }));
  const page = await read();
  expect(page.items).toMatchObject([{ group: "unresolved", id: replyId }]);
  expect(JSON.stringify(page)).not.toMatch(/missingCheck|Late answer|connectionId|entryId/);
  await f.agent.enable(false, 1);
  expect((await read()).items).toEqual([]);
  await f.agent.enable(true, 2);
  expect((await read()).items).toEqual([]);
});
