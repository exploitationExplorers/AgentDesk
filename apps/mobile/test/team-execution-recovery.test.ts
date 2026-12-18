import { expect, it, vi } from "vite-plus/test";
import type { TeamExecutionPage } from "@agentdesk/shared";
import { createTeamClient, type TeamConnection } from "../src/team/team-client";

const connection: TeamConnection = {
  origin: "https://team.example.com",
  token: "test-token",
  roomId: "room-1",
  memberId: "member-1",
  roomName: "Example project",
};

function page(start: number, end: number, truncated = false): TeamExecutionPage {
  return {
    cursor: end,
    truncated,
    entries: Array.from({ length: end - start + 1 }, (_, index) => ({
      seq: start + index,
      id: `00000000-0000-4000-8000-${String(start + index).padStart(12, "0")}`,
      kind: "stage",
      text: "Working",
      attempt: 1,
      createdAt: "2026-12-03T00:00:00Z",
    })),
  };
}

function response(history: TeamExecutionPage) {
  return { ok: true, status: 200, json: async () => history };
}

it("continues from the last successful cursor after a failed second page", async () => {
  const history = page(1, 25);
  const fetchTeam = vi
    .fn()
    .mockResolvedValueOnce(response(page(26, 125)))
    .mockRejectedValueOnce(new Error("Connection lost"))
    .mockResolvedValueOnce(response(page(26, 125)))
    .mockResolvedValueOnce(response(page(126, 135)));
  const client = createTeamClient(fetchTeam);

  await expect(client.execution(connection, "task-1", { history })).rejects.toThrow(
    "Connection lost",
  );
  await expect(client.execution(connection, "task-1", { history })).resolves.toEqual(page(1, 135));
  expect(fetchTeam.mock.calls.map(([url]) => new URL(url).searchParams.get("after"))).toEqual([
    "25",
    "125",
    "25",
    "125",
  ]);
});

it("replaces the old history when the server replays after restoring an older database", async () => {
  const history = page(125, 140, true);
  const replay = page(1, 3);
  const fetchTeam = vi.fn().mockResolvedValueOnce(response(replay));
  await expect(
    createTeamClient(fetchTeam).execution(connection, "task-1", { history }),
  ).resolves.toEqual(replay);
});

it("clears a prior history when the restored database contains no events", async () => {
  const emptyPage = page(1, 0);
  const fetchTeam = vi.fn().mockResolvedValueOnce(response(emptyPage));
  await expect(
    createTeamClient(fetchTeam).execution(connection, "task-1", { history: page(1, 3) }),
  ).resolves.toEqual(emptyPage);
});

it("replaces the visible window when the server can no longer fill a gap", async () => {
  const history = page(1, 25);
  const retained = page(40, 90, true);
  const fetchTeam = vi.fn().mockResolvedValueOnce(response(retained));
  await expect(
    createTeamClient(fetchTeam).execution(connection, "task-1", { history }),
  ).resolves.toEqual(retained);
});

it("bounds the in-memory window as new records arrive", async () => {
  const fetchTeam = vi.fn().mockResolvedValueOnce(response(page(241, 243)));
  await expect(
    createTeamClient(fetchTeam).execution(connection, "task-1", { history: page(1, 240) }),
  ).resolves.toEqual(page(4, 243, true));
});

it("rejects an unmarked gap or repeated sequence within a response", async () => {
  const malformed = page(26, 28);
  malformed.entries.splice(1, 1, ...page(26, 26).entries);
  const fetchTeam = vi
    .fn()
    .mockResolvedValueOnce(response(page(40, 90)))
    .mockResolvedValueOnce(response(malformed));
  const client = createTeamClient(fetchTeam);
  await expect(
    client.execution(connection, "task-1", { history: page(1, 25) }),
  ).rejects.toMatchObject({ issue: "unavailable" });
  await expect(
    client.execution(connection, "task-1", { history: page(1, 25) }),
  ).rejects.toMatchObject({ issue: "unavailable" });
});
