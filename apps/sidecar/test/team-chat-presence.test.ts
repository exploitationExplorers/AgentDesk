import { randomUUID } from "node:crypto";
import {
  TeamChatCursorHeader,
  TeamChatListenerExpired,
  TeamChatListenerResult,
  teamChatListening,
  TeamInboxPage,
} from "@agentdesk/shared";
import { expect, it, vi } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";

it("only the current authenticated listener can announce, refresh and release presence", async () => {
  const db = openDatabase(":memory:");
  try {
    const service = new TeamService(db.db);
    const owner = await service.create({ name: "Listeners", goal: "Read", ownerName: "Lead" });
    const human = await service.authenticate(owner.token);
    const pair = await service.pair({ code: (await service.pairCode(human)).code, name: "One" });
    const agent = await service.authenticate(pair.token);
    const scope = {
      roomId: agent.roomId,
      memberId: agent.memberId,
      connectionId: agent.connectionId!,
    };
    const app = createTeamApp(service, { adminKey: randomUUID() });
    const post = (action: string, body: object = {}, token = pair.token) =>
      app.request("/team-api/v1/chat/listener", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ ...scope, action, ...body }),
      });
    const connection = async () => (await service.detail(human)).me.connections![0]!;
    const poll = (listenerId?: string) =>
      service.chat.read(agent, { ...scope, mode: "listen", listenerId });
    const start = async () =>
      TeamChatListenerResult.parse(await (await post("start")).json()).listenerId;
    expect((await post("start", {}, owner.token)).status).toBe(403);
    expect((await post("start", { connectionId: randomUUID() })).status).toBe(403);
    expect((await post("heartbeat")).status).toBe(400);
    await poll();
    expect(teamChatListening(await connection())).toBe(false);
    const old = await start();
    expect(teamChatListening(await connection())).toBe(false);
    const message = await service.message(human, {
      requestId: randomUUID(),
      content: "Hello",
      mentionConnectionIds: [scope.connectionId],
    });
    await poll(old);
    expect(teamChatListening(await connection())).toBe(true);
    expect(JSON.stringify(await service.detail(human)).includes(old)).toBe(false);
    const current = await start();
    expect(teamChatListening(await connection())).toBe(false);
    await poll(current);
    await post("stop", { listenerId: old });
    await service.chat.read(agent, scope);
    const late = { ...scope, messageId: message.id, listenerId: old };
    for (const task of [
      () => poll(old),
      () => service.chat.progress(agent, late),
      () => service.chat.reply(agent, { ...late, content: "late" }),
    ])
      await expect(task()).rejects.toMatchObject({ code: "CONFLICT" });
    expect(teamChatListening(await connection())).toBe(true);
    await post("stop", { listenerId: current });
    await post("stop", { listenerId: current });
    await expect(poll(current)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(teamChatListening(await connection())).toBe(false);
    const expires = await start();
    await poll(expires);
    const first = await connection();
    expect(teamChatListening(first)).toBe(true);
    const now = Date.parse(first.listenerExpiresAt!);
    expect(teamChatListening(first, now)).toBe(false);
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      await expect(poll(expires)).rejects.toMatchObject({ code: "CONFLICT" });
      expect((await connection()).chatMode).toBeUndefined();
    } finally {
      clock.mockRestore();
    }
  } finally {
    db.close();
  }
});

it("limits retries to one current reservation without exposing a different or replaced turn", async () => {
  const db = openDatabase(":memory:");
  try {
    const service = new TeamService(db.db);
    const owner = await service.create({ name: "Cursor", goal: "Recover", ownerName: "Lin" });
    const human = await service.authenticate(owner.token);
    const pair = await service.pair({ code: (await service.pairCode(human)).code, name: "One" });
    const agent = await service.authenticate(pair.token);
    const scope = {
      roomId: agent.roomId,
      memberId: agent.memberId,
      connectionId: agent.connectionId!,
    };
    const start = () => service.chat.listener(agent, { ...scope, action: "start" });
    const lease = await start();
    const read = (after: number, listenerId = lease.listenerId) =>
      service.chat.read(agent, { ...scope, mode: "listen", after, listenerId }, true, true, true);
    const send = (content: string, supersedesMessageId?: string) =>
      service.message(human, {
        requestId: randomUUID(),
        mentionConnectionIds: [scope.connectionId],
        content,
        supersedesMessageId,
      });
    const old = await send("old");
    const same = await Promise.all([read(0), read(0)]);
    expect(same.map((p) => p.messages[0]?.id)).toEqual([old.id, old.id]);
    const replacement = await send("new", old.id);
    expect(await read(0)).toMatchObject({ messages: [], after: old.seq });
    await expect(read(replacement.seq)).rejects.toThrow("TEAM_CHAT_CURSOR");
    expect((await read(old.seq)).messages[0]?.id).toBe(replacement.id);
    await expect(read(0)).rejects.toThrow("TEAM_CHAT_CURSOR");
    const next = await start();
    await expect(read(old.seq)).rejects.toThrow("TEAM_LISTENER_EXPIRED");
    expect((await read(0, next.listenerId)).messages).toEqual([]);
    const legacy = await send("legacy");
    const poll = () => service.chat.read(agent, { ...scope, ...next, mode: "listen" });
    expect((await poll()).messages[0]?.id).toBe(legacy.id);
    expect((await poll()).messages).toEqual([]);
  } finally {
    db.close();
  }
});

async function resumeFixture(service: TeamService) {
  const owner = await service.create({ name: "Resume", goal: "Recover", ownerName: "Lin" });
  const human = await service.authenticate(owner.token);
  const pair = await service.pair({ code: (await service.pairCode(human)).code, name: "One" });
  const agent = await service.authenticate(pair.token);
  const scope = {
    roomId: agent.roomId,
    memberId: agent.memberId,
    connectionId: agent.connectionId!,
  };
  const app = createTeamApp(service, { adminKey: randomUUID() });
  const post = (path: string, body: object, token = pair.token) =>
    app.request("/team-api/v1/chat/" + path, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        [TeamChatCursorHeader]: "1",
      },
      body: JSON.stringify({ ...scope, ...body }),
    });
  const listener = async (body: object) => {
    const response = await post("listener", body);
    expect(response.status).toBe(200);
    return TeamChatListenerResult.parse(await response.json()).listenerId;
  };
  const poll = async (listenerId: string, after = 0) => {
    const response = await post("inbox", { mode: "listen", listenerId, after });
    expect(response.status).toBe(200);
    const page = TeamInboxPage.parse(await response.json());
    expect(page.cursorAccepted).toBe(true);
    return page;
  };
  const connection = async () => (await service.detail(human)).me.connections![0]!;
  return { post, listener, poll, connection, human, scope, owner };
}

it("only resumes the last expired lease in its own scope and waits for a poll to show online", async () => {
  const db = openDatabase(":memory:");
  const clock = vi.spyOn(Date, "now");
  try {
    const service = new TeamService(db.db);
    const { listener, connection, poll, post, human, scope, owner } = await resumeFixture(service);
    const listenerId = await listener({ action: "start" });
    const resume = { action: "resume", listenerId, requestId: randomUUID(), after: 0 };
    await poll(listenerId);
    expect((await post("listener", resume)).status).toBe(409);
    clock.mockReturnValue(Date.parse((await connection()).listenerExpiresAt!));
    expect((await post("listener", resume, owner.token)).status).toBe(403);
    for (const key of Object.keys(scope))
      expect((await post("listener", { ...resume, [key]: randomUUID() })).status).toBe(403);
    for (const key of ["listenerId", "requestId", "after"])
      expect((await post("listener", { ...resume, [key]: undefined })).status).toBe(400);
    expect((await post("listener", { ...resume, listenerId: randomUUID() })).status).toBe(409);
    expect((await post("listener", { ...resume, after: 1 })).status).toBe(409);
    const [current, retry] = await Promise.all([listener(resume), listener(resume)]);
    expect(current).not.toBe(listenerId);
    expect(retry).toBe(current);
    expect((await post("listener", { ...resume, listenerId: current })).status).toBe(409);
    expect(teamChatListening(await connection())).toBe(false);
    await listener({ action: "stop", listenerId });
    await poll(current);
    expect(await listener(resume)).toBe(current);
    expect(teamChatListening(await connection())).toBe(true);
    await listener({ action: "stop", listenerId: current });
    clock.mockReturnValue(Date.now() + 60_000);
    expect((await post("listener", resume)).status).toBe(409);
    expect((await post("listener", { ...resume, listenerId: current })).status).toBe(409);
    const replaced = await listener({ action: "start" });
    const latest = await listener({ action: "start" });
    clock.mockReturnValue(Date.now() + 60_000);
    expect((await post("listener", { ...resume, listenerId: replaced })).status).toBe(409);
    await service.connections.revoke(human, scope.connectionId);
    expect((await post("listener", { ...resume, listenerId: latest })).status).toBe(401);
  } finally {
    clock.mockRestore();
    db.close();
  }
});

it.each(["after", "seq"] as const)(
  "rotates once for competing resumes at claim.%s and rejects late receipts",
  async (cursor) => {
    const db = openDatabase(":memory:");
    const clock = vi.spyOn(Date, "now");
    try {
      const service = new TeamService(db.db);
      const { listener, connection, poll, post, human, scope } = await resumeFixture(service);
      const listenerId = await listener({ action: "start" });
      const send = (content: string) =>
        service.message(human, {
          requestId: randomUUID(),
          mentionConnectionIds: [scope.connectionId],
          content,
        });
      const first = await send("first");
      const after = (await poll(listenerId)).after;
      expect(after).toBe(first.seq);
      const reply = { listenerId, messageId: first.id, content: "done" };
      expect((await post("reply", reply)).status).toBe(200);
      const second = await send("second");
      const { seq } = second;
      expect((await poll(listenerId, after)).after).toBe(seq);
      clock.mockReturnValue(Date.parse((await connection()).listenerExpiresAt!));
      const resume = { action: "resume", listenerId, after: { after, seq }[cursor] };
      const invalid = { ...resume, after: 0, requestId: randomUUID() };
      const rejected = await post("listener", invalid);
      expect(rejected.status).toBe(409);
      expect(await rejected.json()).toMatchObject({ error: { message: "TEAM_CHAT_CURSOR" } });
      const requests = [randomUUID(), randomUUID()].map((requestId) => ({ ...resume, requestId }));
      let notifications = 0;
      const unsubscribe = service.chat.subscribe(scope.roomId, () => notifications++);
      const results = await Promise.all(requests.map((body) => post("listener", body)));
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const winner = results.findIndex((r) => r.ok);
      const current = TeamChatListenerResult.parse(await results[winner]!.json()).listenerId;
      expect(await listener(requests[winner]!)).toBe(current);
      unsubscribe();
      expect(notifications).toBe(cursor === "seq" ? 1 : 0);
      const changed = { ...requests[winner], after: cursor === "after" ? seq : after };
      expect((await post("listener", changed)).status).toBe(409);
      const late = { listenerId, messageId: second.id };
      for (const response of [
        await post("inbox", { listenerId, mode: "listen", after }),
        await post("progress", late),
        await post("reply", { ...late, content: "late" }),
      ]) {
        expect(response.status).toBe(409);
        TeamChatListenerExpired.parse(await response.json());
      }
      const page = await poll(current, resume.after);
      expect(page.after).toBe(seq);
      expect(page.messages.map((m) => m.id)).toEqual(cursor === "after" ? [second.id] : []);
      const detail = await service.detail(human);
      const delivery = detail.messages.find((m) => m.id === second.id)?.deliveries?.[0];
      expect(delivery?.status).toBe(cursor === "after" ? "running" : "failed");
      expect((await poll(current, seq)).messages).toEqual([]);
    } finally {
      clock.mockRestore();
      db.close();
    }
  },
);
