import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { TeamChatListenerInput, TeamInboxInput } from "@agentdesk/shared";
import { listenTeamChat } from "../src/team/chat-listener.js";
import { teamRequest, TeamRequestError } from "../src/team/client.js";

const server = "http://127.0.0.1";
const conflict = (message: string) =>
  Response.json({ error: { code: "CONFLICT", message } }, { status: 409 });

test("distinguishes a dropped error body from a complete unknown conflict", async (t) => {
  const dropped = new TypeError("socket closed");
  const body = new ReadableStream({ start: (controller) => controller.error(dropped) });
  const responses = [new Response(body, { status: 409 }), new Response("?", { status: 409 })];
  t.mock.method(globalThis, "fetch", async () => responses.shift());
  const read = () => teamRequest(server, undefined, "/chat/inbox", {});
  await assert.rejects(read(), (error) => error === dropped);
  await assert.rejects(
    read(),
    (error) => error instanceof TeamRequestError && error.status === 409,
  );
});

for (const mode of ["rotated", "replaced", "legacy"] as const) {
  test(`does not replay a late reply or acquire another listener when ${mode}`, async (t) => {
    const scope = { roomId: randomUUID(), memberId: randomUUID(), connectionId: randomUUID() };
    const previous = randomUUID();
    const rotated = randomUUID();
    const actions: TeamChatListenerInput[] = [];
    const polls: [string | undefined, number][] = [];
    let calls = 0;
    let replies = 0;
    t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
      if (url.endsWith("/chat/events")) return new Response(null, { status: 404 });
      const data: unknown = JSON.parse(String(options.body));
      if (url.endsWith("/chat/listener")) {
        const input = TeamChatListenerInput.parse(data);
        actions.push(input);
        if (input.action === "resume") {
          if (mode === "legacy") return new Response(null, { status: 400 });
          if (mode === "replaced") return conflict("TEAM_LISTENER_NOT_RESUMABLE");
          return Response.json({ listenerId: rotated });
        }
        return Response.json({
          listenerId: input.action === "start" ? previous : input.listenerId,
        });
      }
      if (url.endsWith("/chat/inbox")) {
        const { listenerId, after } = TeamInboxInput.parse(data);
        polls.push([listenerId, after]);
        if (polls.length > 1) return conflict("TEAM_CHAT_CURSOR");
        return Response.json({
          ...scope,
          cursorAccepted: true,
          supportsProgress: true,
          after: 7,
          more: false,
          messages: [
            {
              id: randomUUID(),
              seq: 7,
              authorKind: "human",
              content: "Review",
              createdAt: new Date().toISOString(),
              answered: false,
              truncated: false,
            },
          ],
        });
      }
      if (url.endsWith("/chat/progress")) return Response.json({ active: true });
      replies++;
      return conflict("TEAM_LISTENER_EXPIRED");
    });
    await assert.rejects(
      listenTeamChat({ ...scope, server, token: randomUUID() }, undefined, false, undefined, {
        prepare: async () => {},
        respond: async () => {
          calls++;
          return "Late";
        },
      }),
      (error) =>
        error instanceof TeamRequestError && error.status === (mode === "legacy" ? 400 : 409),
    );
    assert.equal(calls, 1);
    assert.equal(replies, 1);
    assert.deepEqual(
      actions.map((a) => a.action),
      ["start", "resume", "stop"],
    );
    const [, resume, stop] = actions;
    assert.ok(resume?.action === "resume" && resume.listenerId === previous && resume.after === 7);
    assert.ok(
      stop?.action === "stop" && stop.listenerId === (mode === "rotated" ? rotated : previous),
    );
    assert.deepEqual(
      polls,
      mode === "rotated"
        ? [
            [previous, 0],
            [rotated, 7],
          ]
        : [[previous, 0]],
    );
  });
}
