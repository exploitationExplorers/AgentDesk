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
