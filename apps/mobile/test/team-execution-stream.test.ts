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
const emptyHistory: TeamExecutionPage = { cursor: 0, entries: [], truncated: false };

function page(seq: number): TeamExecutionPage {
  return {
    cursor: seq,
    truncated: false,
    entries: [
      {
        seq,
        id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
        kind: "stage",
        text: "Working 🚀",
        attempt: 1,
        createdAt: "2026-12-03T00:00:00Z",
      },
    ],
  };
}

function streamResponse(...frames: string[]) {
  const bytes = new TextEncoder().encode(frames.join(""));
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let offset = 0; offset < bytes.length; offset += 1) {
          controller.enqueue(bytes.subarray(offset, offset + 1));
        }
        controller.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream; charset=utf-8" } },
  );
}

function frame(history: TeamExecutionPage) {
  return `data: ${JSON.stringify(history)}\r\n\r\n`;
}

it("merges fragmented UTF-8 frames and reconnects from the last completed page", async () => {
  const first = page(1);
  const second = page(2);
  const fetchTeam = vi
    .fn()
    .mockResolvedValueOnce(
      streamResponse(": comment\r\n\r\n", frame(first), frame(second).slice(0, -2)),
    )
    .mockResolvedValueOnce(streamResponse(frame(second), frame({ ...second, entries: [] })));
  const client = createTeamClient(fetchTeam);
  const signal = new AbortController().signal;
  const onHistory = vi.fn<(history: TeamExecutionPage) => void>();

  await expect(
    client.streamExecution(connection, "task/one", emptyHistory, signal, onHistory),
  ).resolves.toBe("closed");
  expect(onHistory.mock.calls).toEqual([[first]]);

  await client.streamExecution(connection, "task/one", first, signal, onHistory);
  const merged = { ...second, entries: [...first.entries, ...second.entries] };
  expect(onHistory.mock.calls).toEqual([[first], [merged], [merged]]);
  expect(fetchTeam.mock.calls.map(([url]) => new URL(url).searchParams.get("after"))).toEqual([
    "0",
    "1",
  ]);
  expect(fetchTeam).toHaveBeenLastCalledWith(
    `${connection.origin}/team-api/v1/tasks/task%2Fone/events/stream?after=1`,
    expect.objectContaining({
      credentials: "omit",
      redirect: "error",
      headers: { Accept: "text/event-stream", Authorization: "Bearer test-token" },
    }),
  );
});

it("cancels the body on task switch even when no event is arriving", async () => {
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({ cancel });
  const fetchTeam = vi
    .fn()
    .mockResolvedValue(new Response(body, { headers: { "Content-Type": "text/event-stream" } }));
  const controller = new AbortController();
  const onHistory = vi.fn();
  const subscription = createTeamClient(fetchTeam).streamExecution(
    connection,
    "task-1",
    emptyHistory,
    controller.signal,
    onHistory,
  );
  await Promise.resolve();
  controller.abort();
  await expect(subscription).resolves.toBe("closed");
  expect(cancel).toHaveBeenCalledOnce();
  expect(body.locked).toBe(false);
  expect(onHistory).not.toHaveBeenCalled();
});

it.each([401, 403])("does not treat revoked access (HTTP %s) as an old server", async (status) => {
  const fetchTeam = vi.fn().mockResolvedValue(new Response(null, { status }));
  await expect(
    createTeamClient(fetchTeam).streamExecution(
      connection,
      "task-1",
      emptyHistory,
      new AbortController().signal,
      vi.fn(),
    ),
  ).rejects.toMatchObject({ issue: "sessionExpired" });
});

it("falls back to polling when the server has no execution stream route", async () => {
  const fetchTeam = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
  await expect(
    createTeamClient(fetchTeam).streamExecution(
      connection,
      "task-1",
      emptyHistory,
      new AbortController().signal,
      vi.fn(),
    ),
  ).resolves.toBe("unsupported");
});

it("rejects a page with a gap instead of advancing the cursor", async () => {
  const fetchTeam = vi.fn().mockResolvedValue(streamResponse(frame(page(3))));
  const onHistory = vi.fn();
  await expect(
    createTeamClient(fetchTeam).streamExecution(
      connection,
      "task-1",
      page(1),
      new AbortController().signal,
      onHistory,
    ),
  ).rejects.toMatchObject({ issue: "unavailable" });
  expect(onHistory).not.toHaveBeenCalled();
});
