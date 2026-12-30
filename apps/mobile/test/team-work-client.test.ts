import { describe, it, expect, vi } from "vite-plus/test";
import { prepareTeamWork, workReceivedAt } from "@agentdesk/shared";
import { createTeamWorkClient } from "../src/team/team-work-client";
import type { TeamFetch } from "../src/team/team-http";
let sequence = 0;
function randomUUID() {
  return `1534c427-c2a4-4319-8be2-${String(++sequence).padStart(12, "0")}`;
}
const c = {
  origin: "https://team.example.com",
  token: "test-only",
  roomId: randomUUID(),
  memberId: randomUUID(),
  roomName: "One",
};
const { roomId, memberId } = c;
const job = { kind: "campaign", brief: "试打日" } as const;
const item = {
  roomId,
  memberId,
  id: randomUUID(),
  job,
  origin: "human",
  revision: 1,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  status: "requested",
};
const board = {
  roomId,
  memberId,
  items: [item],
  playbooks: [],
  allowed: ["campaign"],
  connections: [],
  rank: "unavailable",
  image: false,
};
const response = (value: unknown) => ({ ok: true, status: 200, json: async () => value });
const input = { requestId: randomUUID(), job };
describe("mobile operations", () => {
  it("submits explicitly and rejects mismatched results, device sessions and cancelled reads", async () => {
    const fetchTeam = vi
      .fn<TeamFetch>()
      .mockResolvedValueOnce(response(item))
      .mockResolvedValueOnce(response({ ...item, memberId: randomUUID() }))
      .mockResolvedValueOnce(response(board))
      .mockResolvedValueOnce(response({ ...board, items: [{ ...item, roomId: randomUUID() }] }));
    const client = createTeamWorkClient(fetchTeam);
    const controller = new AbortController(),
      { signal } = controller;
    await expect(client.submit(c, input, signal)).resolves.toMatchObject(item);
    expect(fetchTeam).toHaveBeenCalledWith(
      c.origin + "/team-api/v1/operations/work",
      expect.objectContaining({ method: "POST", signal, body: JSON.stringify(input) }),
    );
    await expect(client.submit(c, input, signal)).rejects.toThrow("unavailable");
    await expect(client.list(c, signal)).resolves.toMatchObject(board);
    await expect(client.list(c, signal)).rejects.toThrow("unavailable");
    await expect(client.submit({ ...c, deviceId: randomUUID() }, input, signal)).rejects.toThrow(
      "unavailable",
    );
    controller.abort();
    await expect(client.list(c, signal)).rejects.toThrow("unavailable");
    expect(fetchTeam).toHaveBeenCalledTimes(4);
  });
  it("keeps a retry id only for unchanged submissions and never accepts signed image URLs", () => {
    const retry = prepareTeamWork("campaign", job.brief, "", "", input, randomUUID);
    expect(retry).toEqual(input);
    expect(
      prepareTeamWork("campaign", job.brief, "新稿", "", retry, randomUUID)?.requestId,
    ).not.toBe(input.requestId);
    expect(
      prepareTeamWork(
        "image",
        "brand",
        "https://example.com/new.png?token=1",
        "",
        undefined,
        randomUUID,
      ),
    ).toBeUndefined();
  });
});

it("requests dispatch metadata explicitly and never applies receipts from a different connection or version", async () => {
  const connectionId = randomUUID();
  const receivedAt = new Date().toISOString();
  const entry = { ...item, connectionId };
  const dispatch = {
    checks: [{ connectionId, checkedAt: receivedAt }],
    pickups: [{ id: item.id, connectionId, revision: 1, receivedAt }],
  };
  const fetchTeam = vi
    .fn<TeamFetch>()
    .mockResolvedValueOnce(response({ ...board, items: [entry], dispatch }));
  const result = await createTeamWorkClient(fetchTeam).list(c, new AbortController().signal);
  expect(fetchTeam.mock.calls[0]?.[0]).toBe(c.origin + "/team-api/v1/operations/work?dispatch=1");
  const current = result.items[0]!;
  expect(workReceivedAt(result, current)).toBe(receivedAt);
  expect(workReceivedAt(result, { ...current, connectionId: randomUUID() })).toBeUndefined();
  expect(workReceivedAt(result, { ...current, revision: 3, status: "returned" })).toBeUndefined();
  expect(workReceivedAt(result, { ...current, status: "blocked" })).toBeUndefined();
});
