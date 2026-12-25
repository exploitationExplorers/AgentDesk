import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vite-plus/test";
import {
  TeamDetail,
  TeamMessage,
  TeamMobileSession,
  TeamOperation,
  TeamSession,
} from "@agentdesk/shared";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";

const project = {
  name: "Example project",
  ownerName: "Project owner",
  goal: "Verify mobile project access",
  repository: "https://example.com/team/workbench.git",
  baseRevision: "a".repeat(40),
};

it("pairs once, isolates projects, restricts writes and closes only the revoked device's stream", async () => {
  const db = openDatabase(":memory:");
  const service = new TeamService(db.db);
  const app = createTeamApp(service, { adminKey: "unused" });
  const controller = new AbortController();
  const readers: ReadableStreamDefaultReader<Uint8Array>[] = [];
  const request = (path: string, token?: string, body?: object) =>
    app.request(`/team-api/v1${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  try {
    const owner = await service.create(project);
    const other = await service.create(project);
    const codeResponse = await request("/mobile-pairing-code", owner.token, {});
    expect(codeResponse.status).toBe(201);
    const { code } = await codeResponse.json();
    const pair = (name: string) => request("/mobile-pair", undefined, { code, name });
    const responses = await Promise.all([pair("Phone"), pair("Duplicate")]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 401]);
    const successful = responses.find((response) => response.status === 201);
    const mobile = TeamMobileSession.parse(await successful?.json());
    expect(mobile.member.id).toBe(owner.member.id);
    expect((await request("/room", mobile.token)).status).toBe(200);
    expect((await request("/invites", mobile.token, {})).status).toBe(403);
    expect((await request("/mobile-pairing-code", mobile.token, {})).status).toBe(403);
    expect(await (await request("/mobile-devices", other.token)).json()).toEqual([]);
    const revokePath = `/mobile-devices/${mobile.device.id}/revoke`;
    expect((await request(revokePath, other.token, {})).status).toBe(404);

    const task = await service.createTask(await service.authenticate(owner.token), {
      title: "Review mobile access",
      instructions: "Read a task from two sessions",
      assigneeId: owner.member.id,
      acceptance: ["A single device can be disconnected"],
    });
    const foreignTask = await service.createTask(await service.authenticate(other.token), {
      title: "Foreign task",
      instructions: "This task belongs to a separate project",
      assigneeId: other.member.id,
      acceptance: ["Project tasks remain isolated"],
    });
    const followUpPath = `/tasks/${task.id}/follow-ups`;
    const agentPairing = await request("/pairing-code", owner.token, {});
    const { code: agentCode } = await agentPairing.json();
    const pairedAgent = await request("/pair", undefined, { code: agentCode, name: "Agent" });
    const agent = TeamSession.parse(await pairedAgent.json());
    const followUp = { requestId: randomUUID(), content: "What did the latest check find?" };
    expect((await request("/messages", mobile.token, followUp)).status).toBe(403);
    expect((await request(followUpPath, agent.token, followUp)).status).toBe(403);
    expect(
      (await request(`/tasks/${foreignTask.id}/follow-ups`, mobile.token, followUp)).status,
    ).toBe(404);
    expect(
      (await request(followUpPath, mobile.token, { ...followUp, taskId: foreignTask.id })).status,
    ).toBe(400);
    const submissions = await Promise.all([
      request(followUpPath, mobile.token, followUp),
      request(followUpPath, owner.token, followUp),
    ]);
    expect(submissions.map((response) => response.status)).toEqual([201, 201]);
    const [first, retry] = await Promise.all(
      submissions.map(async (response) => TeamMessage.parse(await response.json())),
    );
    expect(first).toMatchObject({
      taskId: task.id,
      authorId: owner.member.id,
      content: followUp.content,
    });
    expect(retry).toEqual(first);
    expect(
      (await request(followUpPath, mobile.token, { ...followUp, content: "Changed message" })).ok,
    ).toBe(false);
    const discussion = TeamDetail.parse(await (await request("/room", owner.token)).json());
    expect(discussion.messages.filter((message) => message.taskId === task.id)).toEqual([first]);
    const mobileView = TeamDetail.parse(await (await request("/room", mobile.token)).json());
    expect(mobileView.messages).toEqual([first]);
    expect(mobileView.me.connections).toBeUndefined();
    expect(mobileView.members.every((m) => !m.connections)).toBe(true);
    expect((await request("/chat/events", mobile.token)).status).toBe(403);
    expect((await request("/chat/inbox", mobile.token, {})).status).toBe(403);
    for (const token of [mobile.token, owner.token]) {
      const response = await request(`/tasks/${task.id}/events/stream`, token);
      expect(response.status).toBe(200);
      if (!response.body) throw new Error("Expected an execution stream");
      const reader = response.body.getReader();
      readers.push(reader);
      expect((await reader.read()).done).toBe(false);
    }
    expect((await request(revokePath, owner.token, {})).status).toBe(200);
    expect((await readers[0]?.read())?.done).toBe(true);
    expect((await request("/room", mobile.token)).status).toBe(401);
    expect((await request(followUpPath, mobile.token, followUp)).status).toBe(401);
    expect((await request("/room", owner.token)).status).toBe(200);
  } finally {
    controller.abort();
    await Promise.all(readers.map((reader) => reader.cancel()));
    db.close();
  }
});

it("shares one approval decision across devices and denies revoked or foreign sessions", async () => {
  const db = openDatabase(":memory:");
  try {
    const service = new TeamService(db.db);
    const app = createTeamApp(service, { adminKey: "unused" });
    const owner = await service.create(project);
    const other = await service.create(project);
    const request = (path: string, token?: string, body?: object) =>
      app.request(`/team-api/v1${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    const pairing = await request("/mobile-pairing-code", owner.token, {});
    const { code } = (await pairing.json()) as { code: string };
    const paired = await request("/mobile-pair", undefined, { code, name: "Phone" });
    const mobile = TeamMobileSession.parse(await paired.json());
    const push = vi.fn(
      async (..._args: Parameters<typeof fetch>) => new Response("{}", { status: 200 }),
    );
    vi.stubGlobal("fetch", push);
    expect(
      (
        await request("/mobile-notifications", mobile.token, {
          token: "ExponentPushToken[test-device]",
          platform: "ios",
        })
      ).status,
    ).toBe(200);
    const operationId = randomUUID();
    const proposal = await request("/operations", owner.token, {
      requestId: operationId,
      tool: "project.goal.update",
      value: "Validate the shared decision",
    });
    expect(proposal.status).toBe(201);
    expect(push).toHaveBeenCalledOnce();
    expect(JSON.parse(String(push.mock.calls[0]?.[1]?.body))).toMatchObject([
      {
        to: "ExponentPushToken[test-device]",
        data: { roomId: owner.room.id, approvalId: operationId },
      },
    ]);
    expect(
      (
        await request("/operations", owner.token, {
          requestId: operationId,
          tool: "project.goal.update",
          value: "Validate the shared decision",
        })
      ).status,
    ).toBe(201);
    expect(push).toHaveBeenCalledOnce();

    const mobilePath = `/mobile-approvals/${operationId}`;
    const desktopPath = `/operations/${operationId}/action`;
    expect((await request(mobilePath, other.token)).status).toBe(404);
    expect((await request(mobilePath, mobile.token, { action: "execute" })).status).toBe(400);
    const [phoneDecision, desktopDecision] = await Promise.all([
      request(mobilePath, mobile.token, { action: "approve" }),
      request(desktopPath, owner.token, { action: "reject" }),
    ]);
    expect([phoneDecision.status, desktopDecision.status].sort()).toEqual([200, 409]);
    const phoneWon = phoneDecision.status === 200;
    const decision = TeamOperation.parse(await (phoneWon ? phoneDecision : desktopDecision).json());
    expect(decision.status).toBe(phoneWon ? "approved" : "rejected");
    const retry = await request(mobilePath, mobile.token, {
      action: phoneWon ? "approve" : "reject",
    });
    expect(retry.status).toBe(200);
    expect(TeamOperation.parse(await retry.json())).toEqual(decision);
    expect(TeamOperation.parse(await (await request(mobilePath, mobile.token)).json())).toEqual(
      decision,
    );
    expect(await (await request("/mobile-approvals", mobile.token)).json()).toEqual([]);

    const revoked = await request(`/mobile-devices/${mobile.device.id}/revoke`, owner.token, {});
    expect(revoked.status).toBe(200);
    expect((await request(mobilePath, mobile.token)).status).toBe(401);
    expect((await request(mobilePath, mobile.token, { action: "approve" })).status).toBe(401);
    expect((await request(mobilePath, owner.token)).status).toBe(200);
  } finally {
    vi.unstubAllGlobals();
    db.close();
  }
});
