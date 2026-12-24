import { randomUUID } from "node:crypto";
import {
  TeamDetail,
  TeamInboxPage,
  TeamChatWorkflowHeader,
  TeamChatWorkflowMinutes,
} from "@agentdesk/shared";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { openDatabase, type DbHandle } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";

let db: DbHandle;
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

async function setup() {
  db = openDatabase(":memory:");
  const service = new TeamService(db.db);
  const owner = await service.create({ name: "Design", goal: "Review", ownerName: "Owner" });
  const admin = await service.authenticate(owner.token);
  const join = async (name: string) =>
    service.authenticate(
      (await service.join({ code: (await service.invite(admin)).code, name })).token,
    );
  const author = await join("Author");
  const other = await join("Observer");
  const pair = async (name: string) => {
    const session = await service.pair({ code: (await service.pairCode(admin)).code, name });
    const actor = await service.authenticate(session.token);
    const scope = {
      roomId: actor.roomId,
      memberId: actor.memberId,
      connectionId: actor.connectionId!,
    };
    return {
      actor,
      scope,
      id: scope.connectionId,
      token: session.token,
      read: (mode = "listen") => service.chat.read(actor, { ...scope, mode }, true),
      reply: (messageId: string, content: string) =>
        service.chat.reply(actor, { ...scope, messageId, content }),
    };
  };
  const writer = await pair("Writer");
  const reviewer = await pair("Reviewer");
  const third = await pair("Third");
  const request = {
    content: "Make a short plan",
    requestId: randomUUID(),
    workflowTemplate: "draft-review-revise",
    mentionConnectionIds: [writer.id],
    reviewConnectionId: reviewer.id,
  };
  const start = () => service.message(author, request);
  const snapshot = async () => TeamDetail.parse(await service.detail(admin)).messages;
  const app = createTeamApp(service, { adminKey: randomUUID() });
  const inbox = async (capable: boolean) => {
    const result = await app.request("/team-api/v1/chat/inbox", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + writer.token,
        "Content-Type": "application/json",
        ...(capable && { [TeamChatWorkflowHeader]: "1" }),
      },
      body: JSON.stringify({ ...writer.scope, mode: "listen" }),
    });
    expect(result.status).toBe(200);
    return TeamInboxPage.parse(await result.json());
  };
  return {
    service,
    admin,
    author,
    other,
    writer,
    reviewer,
    third,
    request,
    start,
    snapshot,
    inbox,
  };
}

it("reserves a single authorized stage, survives restart, and never forwards a fourth reply", async () => {
  const { service, admin, author, writer, reviewer, third, request, start, snapshot, inbox } =
    await setup();
  await service.message(author, {
    requestId: randomUUID(),
    mentionConnectionIds: [writer.id],
    content: "unrelated history",
  });
  await writer.read();
  const root = await start();
  expect((await start()).id).toBe(root.id);
  expect((await inbox(false)).messages).toEqual([]);
  const claimed = await Promise.all([inbox(true), inbox(true)]);
  const items = claimed.flatMap((p) => p.messages);
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ id: root.id, workflow: { stage: "draft" } });
  expect(items[0]?.context).toBeUndefined();
  expect((await reviewer.read()).messages).toEqual([]);
  const [draft, duplicate] = await Promise.all([
    writer.reply(root.id, "Initial plan"),
    writer.reply(root.id, "Initial plan"),
  ]);
  expect(duplicate.id).toBe(draft.id);
  expect(draft.mentionConnectionIds).toEqual([reviewer.id]);
  const review = (await reviewer.read()).messages[0]!;
  expect(review).toMatchObject({
    id: draft.id,
    workflow: { stage: "review" },
    content: draft.content,
    originalRequest: { content: request.content, truncated: false },
  });
  expect(review.context).toBeUndefined();
  expect((await third.read()).messages).toEqual([]);
  const feedback = await reviewer.reply(draft.id, "Fix item one");
  expect(feedback.mentionConnectionIds).toEqual([writer.id]);
  const reopened = new TeamService(db.db);
  const revision = TeamInboxPage.parse(
    await reopened.chat.read(writer.actor, { ...writer.scope, mode: "listen" }, true),
  );
  expect(revision.messages).toHaveLength(1);
  expect(revision.messages[0]).toMatchObject({
    id: feedback.id,
    content: feedback.content,
    workflow: { stage: "revise", request: request.content, draft: draft.content },
  });
  expect(revision.messages[0]?.originalRequest).toBeUndefined();
  expect(revision.messages[0]?.context).toBeUndefined();
  const final = await writer.reply(feedback.id, "Fixed");
  expect(final.deliveries).toBeUndefined();
  expect(final.mentionConnectionIds).toBeUndefined();
  expect((await reviewer.read()).messages).toEqual([]);
  expect((await writer.read()).messages).toEqual([]);
  await expect(
    service.message(reviewer.actor, {
      requestId: randomUUID(),
      content: "again",
      replyToId: final.id,
    }),
  ).rejects.toMatchObject({ message: "TEAM_CHAT_WORKFLOW_CLOSED" });
  await expect(writer.reply(feedback.id, "Another")).rejects.toMatchObject({ code: "CONFLICT" });
  const history = await snapshot();
  const workflow = history.find((m) => m.id === root.id)!.workflow!;
  expect(workflow.status).toBe("completed");
  expect(workflow.steps.map((s) => s.replyMessageId)).toEqual([draft.id, feedback.id, final.id]);
  expect(workflow.steps.every((s) => s.startedAt && s.finishedAt)).toBe(true);
  expect(history.filter((m) => m.workflowId === root.id).map((m) => m.workflowStage)).toEqual([
    "draft",
    "review",
    "revise",
  ]);
  await service.message(admin, {
    requestId: randomUUID(),
    content: "Next",
    mentionConnectionIds: [reviewer.id],
  });
  expect((await reviewer.read()).messages[0]?.context).toBeUndefined();
});

it("refuses implicit audiences, agent starts, retargeted handoffs and forged receipts", async () => {
  const { service, author, writer, third, request, start, snapshot } = await setup();
  for (const change of [
    { reviewConnectionId: undefined },
    { reviewConnectionId: writer.id },
    { mentionConnectionIds: [writer.id, third.id] },
    { broadcastAgents: true },
    { mentionIds: [author.memberId] },
    { content: "x".repeat(4001) },
    { workflowTemplate: "loop" },
    { workflow: { status: "active" } },
    { maxRounds: 4 },
  ]) {
    await expect(service.message(author, { ...request, ...change })).rejects.toThrow();
  }
  for (const actor of [writer.actor, { ...author, deviceId: randomUUID() }])
    await expect(service.message(actor, request)).rejects.toMatchObject({ code: "FORBIDDEN" });
  const root = await start();
  await expect(
    service.message(author, { ...request, workflowTemplate: undefined }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    service.message(author, {
      requestId: randomUUID(),
      content: "correction",
      supersedesMessageId: root.id,
      mentionConnectionIds: [writer.id],
    }),
  ).rejects.toThrow();
  await expect(
    service.chat.reply(writer.actor, {
      ...writer.scope,
      messageId: root.id,
      content: "bad",
      handoffConnectionId: third.id,
    }),
  ).rejects.toThrow();
  await expect(
    service.message(third.actor, { requestId: randomUUID(), content: "fake", replyToId: root.id }),
  ).rejects.toThrow();
  await expect(
    service.message(writer.actor, {
      requestId: randomUUID(),
      content: "fake",
      replyToId: root.id,
      mentionConnectionIds: [third.id],
    }),
  ).rejects.toThrow();
  expect((await snapshot()).filter((m) => m.workflowId)).toHaveLength(0);
  expect((await writer.read()).messages).toHaveLength(1);
});

for (const stage of ["draft", "review", "revise"] as const)
  it("stops " + stage + " and rejects late receipts", async () => {
    const { service, admin, author, other, writer, reviewer, start, snapshot } = await setup();
    const root = await start();
    let current = root;
    if (stage !== "draft") current = await writer.reply(root.id, "draft");
    if (stage === "revise") current = await reviewer.reply(current.id, "review");
    const agent = stage === "review" ? reviewer : writer;
    await agent.read();
    const control = { messageId: root.id, connectionId: writer.id };
    for (const actor of [other, writer.actor, { ...author, deviceId: randomUUID() }])
      await expect(service.chat.cancel(actor, control)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    const actor = stage === "review" ? admin : author;
    await service.chat.cancel(actor, control);
    await service.chat.cancel(actor, control);
    expect(
      await service.chat.progress(agent.actor, { ...agent.scope, messageId: current.id }),
    ).toEqual({ active: false });
    await expect(agent.reply(current.id, "late")).rejects.toMatchObject({
      message: "TEAM_CHAT_STOPPED",
    });
    await expect(
      service.message(agent.actor, {
        requestId: randomUUID(),
        content: "late",
        replyToId: current.id,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await snapshot()).find((m) => m.id === root.id)?.workflow).toMatchObject({
      status: "cancelled",
      reason: "stopped",
      cancelledBy: actor.memberId,
    });
  });

it("stops the entire run when a draft submission races a root cancellation", async () => {
  const { service, author, writer, reviewer, start, snapshot } = await setup();
  const root = await start();
  await writer.read();
  const [result, stop] = await Promise.allSettled([
    writer.reply(root.id, "Draft"),
    service.chat.cancel(author, { messageId: root.id, connectionId: writer.id }),
  ]);
  expect(stop.status).toBe("fulfilled");
  const history = await snapshot();
  expect(history.find((m) => m.id === root.id)?.workflow?.status).toBe("cancelled");
  expect(history.filter((m) => m.workflowId === root.id)).toHaveLength(
    result.status === "fulfilled" ? 1 : 0,
  );
  expect((await reviewer.read()).messages).toEqual([]);
  expect((await writer.read()).messages).toEqual([]);
});

for (const participant of ["author", "reviewer"])
  it("stops the draft if the " + participant + " is revoked before handoff", async () => {
    const { service, admin, author, writer, reviewer, start, snapshot } = await setup();
    const root = await start();
    await writer.read();
    if (participant === "author") await service.revoke(admin, author.memberId);
    else await service.connections.revoke(admin, reviewer.id);
    expect(
      await service.chat.progress(writer.actor, { ...writer.scope, messageId: root.id }),
    ).toEqual({ active: false });
    await expect(writer.reply(root.id, "late")).rejects.toThrow();
    expect((await snapshot()).find((m) => m.id === root.id)?.workflow).toMatchObject({
      status: "cancelled",
      reason: "revoked",
    });
  });

it("ends on deadline without a new claim, even after a restart", async () => {
  const { start, writer, admin } = await setup();
  const root = await start();
  const end = Date.parse(root.createdAt) + TeamChatWorkflowMinutes * 60000;
  vi.spyOn(Date, "now").mockReturnValue(end);
  const next = new TeamService(db.db);
  expect(
    (await next.chat.read(writer.actor, { ...writer.scope, mode: "listen" }, true)).messages,
  ).toEqual([]);
  expect((await next.detail(admin)).messages.find((m) => m.id === root.id)?.workflow).toMatchObject(
    { status: "expired", reason: "deadline" },
  );
  await expect(writer.reply(root.id, "late")).rejects.toThrow();
});

it("terminates on provider failure and never reopens via MCP or manual replies", async () => {
  const { service, writer, start, snapshot } = await setup();
  const root = await start();
  await writer.read();
  await service.chat.progress(writer.actor, { ...writer.scope, messageId: root.id, failed: true });
  expect((await writer.read("mcp")).messages).toEqual([]);
  await expect(writer.reply(root.id, "late")).rejects.toMatchObject({
    message: "TEAM_CHAT_WORKFLOW_CLOSED",
  });
  expect((await snapshot()).find((m) => m.id === root.id)?.workflow?.status).toBe("failed");
});

it("revoking the writer cancels the other active client without reassigning a replacement", async () => {
  const { service, admin, writer, reviewer, start, snapshot } = await setup();
  const root = await start();
  const draft = await writer.reply(root.id, "draft");
  await reviewer.read();
  await service.connections.revoke(admin, writer.id);
  expect(
    await service.chat.progress(reviewer.actor, { ...reviewer.scope, messageId: draft.id }),
  ).toEqual({ active: false });
  await expect(reviewer.reply(draft.id, "late")).rejects.toThrow();
  expect((await snapshot()).find((m) => m.id === root.id)?.workflow).toMatchObject({
    status: "cancelled",
    reason: "revoked",
  });
});
