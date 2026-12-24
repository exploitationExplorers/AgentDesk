import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vite-plus/test";
import { openDatabase, type DbHandle } from "../src/db/client";
import { TeamService } from "../src/services/team";

let db: DbHandle;
afterEach(() => db.close());

async function setupRoomWithTwoAgents() {
  db = openDatabase(":memory:");
  const service = new TeamService(db.db);
  const owner = await service.create({
    name: "Context Isolation Room",
    goal: "Keep per-connection context scoped",
    ownerName: "Lead",
    repository: "https://example.com/context.git",
    baseRevision: "a".repeat(40),
  });
  const root = await service.authenticate(owner.token);
  const ticketA = await service.pairCode(root);
  const ticketB = await service.pairCode(root);
  const agentA = await service.pair({ code: ticketA.code, name: "Codex" });
  const agentB = await service.pair({ code: ticketB.code, name: "Gemini" });
  const actorA = await service.authenticate(agentA.token);
  const actorB = await service.authenticate(agentB.token);
  return { service, root, agentA, agentB, actorA, actorB };
}

it("includes prior authorized turns for the same connection and never leaks private turns addressed to another agent", async () => {
  const { service, root, agentA, agentB, actorA, actorB } = await setupRoomWithTwoAgents();

  // Turn 1: addressed only to Agent A.
  const firstToA = await service.message(root, {
    requestId: randomUUID(),
    content: "Draft the API schema for postal codes.",
    mentionIds: [],
    mentionConnectionIds: [agentA.connectionId!],
  });
  const firstPageA = await service.chat.read(actorA, {
    roomId: actorA.roomId,
    memberId: actorA.memberId,
    connectionId: actorA.connectionId,
    mode: "listen",
  });
  expect(firstPageA.messages).toHaveLength(1);
  expect(firstPageA.messages[0]?.context).toBeUndefined();

  await service.chat.reply(actorA, {
    roomId: actorA.roomId,
    memberId: actorA.memberId,
    connectionId: actorA.connectionId,
    messageId: firstToA.id,
    content: "Using string postalCode with leading zeroes preserved.",
  });

  // Private turn addressed ONLY to Agent B — must never leak to Agent A.
  await service.message(root, {
    requestId: randomUUID(),
    content: "PRIVATE_FOR_GEMINI_ONLY: keep the sidebar accent violet.",
    mentionIds: [],
    mentionConnectionIds: [agentB.connectionId!],
  });

  // Turn 2: follow-up addressed to Agent A.
  await service.message(root, {
    requestId: randomUUID(),
    content: "Also document null vs empty string handling.",
    replyToId: firstToA.id,
    mentionIds: [],
    mentionConnectionIds: [agentA.connectionId!],
  });

  const secondPageA = await service.chat.read(actorA, {
    roomId: actorA.roomId,
    memberId: actorA.memberId,
    connectionId: actorA.connectionId,
    mode: "listen",
  });
  expect(secondPageA.messages).toHaveLength(1);
  const contextA = secondPageA.messages[0]?.context ?? [];
  expect(contextA.map((item) => item.content)).toEqual([
    "Draft the API schema for postal codes.",
    "Using string postalCode with leading zeroes preserved.",
  ]);
  expect(contextA.map((item) => item.authorKind)).toEqual(["human", "agent"]);
  expect(contextA[1]?.authorLabel).toBe("Codex");
  expect(JSON.stringify(contextA)).not.toContain("PRIVATE_FOR_GEMINI_ONLY");

  // Agent B must likewise never see Agent A's private turns.
  const pageB = await service.chat.read(actorB, {
    roomId: actorB.roomId,
    memberId: actorB.memberId,
    connectionId: actorB.connectionId,
    mode: "listen",
  });
  expect(pageB.messages).toHaveLength(1);
  expect(pageB.messages[0]?.context).toBeUndefined();
});

it("blocks inbox context access immediately after connection revocation", async () => {
  const { service, root, agentA, actorA } = await setupRoomWithTwoAgents();
  await service.message(root, {
    requestId: randomUUID(),
    content: "Initial prompt",
    mentionIds: [],
    mentionConnectionIds: [agentA.connectionId!],
  });
  await service.connections.revoke(root, agentA.connectionId!);
  await expect(
    service.chat.read(actorA, {
      roomId: actorA.roomId,
      memberId: actorA.memberId,
      connectionId: actorA.connectionId,
      mode: "listen",
    }),
  ).rejects.toThrow();
});
