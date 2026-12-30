import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { requestPortal } from "../src/team/team-portal-client";
import { createTeamClient } from "../src/team/team-client";

const origin = "https://team.example.com";
const account = { id: "a", username: "alex", displayName: "Alex", createdAt: "2026-12-30" };
const room = {
  id: "r1",
  name: "Example",
  ownerId: "m1",
  goal: "Review tasks",
  createdAt: account.createdAt,
};
const member = { id: "m1", roomId: room.id, name: "Alex", role: "owner", revoked: false };
const session = { room, member, token: "fixture-project" };
const { signal } = new AbortController();
const login = { action: "enter", username: " Alex ", password: "test password" } as const;
const send = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("window", { location: { origin } });
  vi.stubGlobal("fetch", send);
});

afterEach(() => {
  vi.unstubAllGlobals();
  send.mockReset();
});

it("submits login only to the same HTTPS portal and maps a minimal, non-device connection", async () => {
  send.mockResolvedValue(Response.json({ account, sessions: [session] }));
  const projects = await requestPortal(login, signal);
  expect(send).toHaveBeenCalledWith("/team-api/v1/auth/portal/enter", {
    method: "POST",
    mode: "same-origin",
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    headers: { "Content-Type": "application/json", "X-Team-Portal": "1" },
    body: JSON.stringify({ mode: "login", username: "alex", password: login.password }),
    signal,
  });
  expect(projects).toEqual([
    {
      origin,
      token: session.token,
      roomId: room.id,
      roomName: room.name,
      memberId: member.id,
      portal: true,
    },
  ]);
});

it("rejects invalid input and insecure origins before making a request", async () => {
  await expect(requestPortal({ ...login, username: "" }, signal)).rejects.toMatchObject({
    issue: "invalidLogin",
  });
  vi.stubGlobal("window", { location: { origin: "http://team.example.com" } });
  await expect(requestPortal(login, signal)).rejects.toMatchObject({ issue: "invalidAddress" });
  expect(send).not.toHaveBeenCalled();
});

it("distinguishes an absent or expired login from an inaccessible project and failed sign-out", async () => {
  send
    .mockResolvedValueOnce(Response.json(null))
    .mockResolvedValueOnce(Response.json({}, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ account, sessions: [] }))
    .mockResolvedValueOnce(Response.json({ ok: false }))
    .mockResolvedValueOnce(Response.json({ ok: true }));
  await expect(requestPortal({ action: "restore" }, signal)).resolves.toBeNull();
  await expect(requestPortal({ action: "restore" }, signal)).resolves.toBeNull();
  await expect(requestPortal({ action: "restore" }, signal)).resolves.toEqual([]);
  await expect(requestPortal({ action: "leave" }, signal)).rejects.toMatchObject({
    issue: "unavailable",
  });
  await expect(requestPortal({ action: "leave" }, signal)).resolves.toBeNull();
});

it("discards inconsistent, revoked, empty and duplicate room grants", async () => {
  for (const sessions of [
    [{ ...session, member: { ...member, roomId: "other" } }],
    [{ ...session, member: { ...member, revoked: true } }],
    [{ ...session, token: " " }],
    [{ ...session, member: { ...member, id: "not-owner" } }],
    [session, session],
  ]) {
    send.mockResolvedValueOnce(Response.json({ account, sessions }));
    await expect(requestPortal({ action: "restore" }, signal)).rejects.toMatchObject({
      issue: "unavailable",
    });
  }
});

it("does not show an approval for a different room or substitute another operation on a deep link", async () => {
  const client = createTeamClient(send);
  const project = {
    origin,
    token: session.token,
    roomId: room.id,
    roomName: room.name,
    memberId: member.id,
  };
  const operation = {
    id: "e35f8b5f-aff9-48d1-b6d1-951ab9e0aa34",
    tool: "project.goal.update",
    status: "pending",
    preview: {
      targetId: room.id,
      before: { value: room.goal, revision: "1" },
      after: "Collect evidence",
    },
    requester: { kind: "human", memberId: member.id, at: account.createdAt },
  };
  send
    .mockResolvedValueOnce(Response.json(operation))
    .mockResolvedValueOnce(Response.json(operation))
    .mockResolvedValueOnce(Response.json([operation]));
  expect((await client.approval(project, operation.id, signal)).id).toBe(operation.id);
  await expect(
    client.approval(project, "9586ea82-e120-464d-9b48-525d065faf41", signal),
  ).rejects.toMatchObject({ issue: "unavailable" });
  await expect(client.approvals({ ...project, roomId: "different" }, signal)).rejects.toMatchObject(
    { issue: "unavailable" },
  );
});
