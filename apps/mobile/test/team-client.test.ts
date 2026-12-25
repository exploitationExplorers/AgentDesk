import { describe, expect, it, vi } from "vite-plus/test";
import { createTeamClient, teamOrigin, type TeamConnection } from "../src/team/team-client";

const connection: TeamConnection = {
  origin: "https://team.example.com",
  token: "test-token",
  memberId: "member-1",
  roomId: "room-1",
  roomName: "Example project",
};
const room = {
  id: connection.roomId,
  name: connection.roomName,
  ownerId: "owner-1",
  goal: "Verify project isolation",
  repository: "https://example.com/example.git",
  baseRevision: "a".repeat(40),
  createdAt: "2026-12-03T00:00:00Z",
};
const member = {
  id: connection.memberId,
  roomId: connection.roomId,
  name: "Reviewer",
  role: "member",
  revoked: false,
};

describe("mobile team client", () => {
  it.each([
    "http://example.com",
    "https://user@example.com",
    "https://example.com/login",
    "invalid",
  ])("rejects unsafe or ambiguous team origins: %s", (address) =>
    expect(() => teamOrigin(address)).toThrow("invalidAddress"),
  );

  it("joins with a member invitation and prevents redirects on credential requests", async () => {
    const fetchTeam = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ token: connection.token, room, member }),
    });
    await expect(
      createTeamClient(fetchTeam).join(`${connection.origin}/`, "Reviewer", "invite"),
    ).resolves.toEqual(connection);
    expect(fetchTeam).toHaveBeenCalledWith(
      `${connection.origin}/team-api/v1/join`,
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        credentials: "omit",
        body: JSON.stringify({ code: "invite", name: "Reviewer" }),
      }),
    );
  });

  it("binds follow-up receipts to the active member and task", async () => {
    const taskId = "93534c54-0187-41be-8d70-08f01766f8bf";
    const input = { requestId: "request-1", content: "What changed?" };
    const receipt = {
      id: "message-1",
      roomId: connection.roomId,
      taskId,
      seq: 1,
      authorId: connection.memberId,
      authorKind: "human",
      createdAt: room.createdAt,
      mentionIds: [],
      content: input.content,
    };
    const fetchTeam = vi
      .fn()
      .mockResolvedValue({ ok: true, status: 201, json: async () => receipt });
    const client = createTeamClient(fetchTeam);
    const signal = new AbortController().signal;
    await expect(client.postFollowUp(connection, taskId, input, signal)).resolves.toEqual(receipt);
    await expect(client.postFollowUp(connection, "foreign-task", input, signal)).rejects.toThrow(
      "unavailable",
    );
    expect(fetchTeam).toHaveBeenCalledWith(
      `${connection.origin}/team-api/v1/tasks/${taskId}/follow-ups`,
      expect.objectContaining({ method: "POST", body: JSON.stringify(input), signal }),
    );
    fetchTeam.mockResolvedValue({ ok: false, status: 403 });
    await expect(client.postFollowUp(connection, taskId, input, signal)).rejects.toThrow(
      "unavailable",
    );
    fetchTeam.mockResolvedValue({ ok: false, status: 401 });
    await expect(client.postFollowUp(connection, taskId, input, signal)).rejects.toThrow(
      "sessionExpired",
    );
  });

  it("rejects an authenticated response from a different project or member", async () => {
    const fetchTeam = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        room,
        me: { ...member, id: "member-2" },
        members: [],
        messages: [],
        tasks: [],
      }),
    });
    await expect(createTeamClient(fetchTeam).room(connection)).rejects.toMatchObject({
      issue: "sessionExpired",
    });
  });

  it("ignores newer task fields and does not retain unrelated project messages", async () => {
    const task = {
      id: "00000000-0000-4000-8000-000000000001",
      roomId: room.id,
      title: "Review the project",
      status: "running",
      instructions: "Check the result",
      progress: "Reading the logs",
    };
    const fetchTeam = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        room,
        me: {
          ...member,
          connections: [
            {
              id: task.id,
              name: "Claude Code",
              chatMode: "listen",
              listenerExpiresAt: room.createdAt,
              chatSeenAt: room.createdAt,
              connectedAt: room.createdAt,
              expiresAt: room.createdAt,
            },
          ],
        },
        members: [
          {
            ...member,
            connections: [
              { name: "Gemini CLI", chatMode: "listen", listenerExpiresAt: room.createdAt },
            ],
          },
        ],
        messages: [
          { text: "Not used in the mobile project view" },
          {
            id: "00000000-0000-4000-8000-000000000005",
            knowledgeMode: "summary",
            content: "Chat-only knowledge request",
          },
          {
            id: "00000000-0000-4000-8000-000000000004",
            workflowTemplate: "draft-review-revise",
            workflow: { status: "active", steps: [{ stage: "review" }] },
            content: "Chat-only collaboration",
          },
          {
            id: "00000000-0000-4000-8000-000000000003",
            supersedesMessageId: "00000000-0000-4000-8000-000000000002",
            content: "Chat-only correction",
          },
        ],
        tasks: [{ ...task, futureField: true }],
      }),
    });
    await expect(createTeamClient(fetchTeam).room(connection)).resolves.toEqual({
      room,
      me: member,
      members: [{ id: member.id, roomId: member.roomId, name: member.name }],
      messages: [],
      tasks: [task],
    });
  });

  it.each([401, 403])(
    "treats HTTP %s on a later history page as revoked access",
    async (status) => {
      const entries = Array.from({ length: 100 }, (_, index) => ({
        id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        seq: index + 8,
        attempt: 1,
        kind: "stage",
        text: "Working",
        createdAt: room.createdAt,
      }));
      const fetchTeam = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ entries, cursor: 107, truncated: true }),
        })
        .mockResolvedValueOnce({ ok: false, status });
      await expect(
        createTeamClient(fetchTeam).execution(connection, "task-1"),
      ).rejects.toMatchObject({ issue: "sessionExpired" });
      expect(fetchTeam).toHaveBeenLastCalledWith(
        `${connection.origin}/team-api/v1/tasks/task-1/events?after=107`,
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: `Bearer ${connection.token}` }),
        }),
      );
    },
  );
});
