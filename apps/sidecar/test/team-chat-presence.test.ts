import { randomUUID } from "node:crypto";
import { teamChatListening, TeamChatListenerResult } from "@agentdesk/shared";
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
