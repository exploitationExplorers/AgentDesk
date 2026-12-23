import { describe, expect, it, vi } from "vite-plus/test";
import type { TeamConnection } from "../src/team/team-client";
import type { TeamFetch } from "../src/team/team-http";
import { recallTeamMemory } from "../src/team/team-memory-client";

const connection: TeamConnection = {
  origin: "https://team.example.com",
  token: "test-only",
  memberId: "member",
  roomId: "workspace",
  roomName: "Workspace",
};
const input = { query: "Release procedure", environment: "test" } as const;
function response(roomId: string, environment: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      roomId,
      references: [],
      handoffs: [
        {
          taskId: "93534c54-0187-41be-8d70-08f01766f8bf",
          title: "Release",
          summary: "Approved procedure",
          revision: "a".repeat(40),
          approvedAt: "2026-12-01T00:00:00Z",
          environment,
        },
      ],
    }),
  };
}

describe("mobile project memory", () => {
  it("uses the authorized HTTPS project route and propagates cancellation", async () => {
    const fetchTeam = vi
      .fn<TeamFetch>()
      .mockResolvedValue(response(connection.roomId, input.environment));
    const { signal } = new AbortController();
    await expect(recallTeamMemory(fetchTeam, connection, input, signal)).resolves.toMatchObject({
      roomId: connection.roomId,
      handoffs: [{ environment: "test" }],
    });
    expect(fetchTeam).toHaveBeenCalledWith(
      `${connection.origin}/team-api/v1/memory/recall`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(input),
        redirect: "error",
        credentials: "omit",
        headers: expect.objectContaining({ Authorization: `Bearer ${connection.token}` }),
        signal,
      }),
    );
  });
  it("rejects room and environment mismatches and distinguishes revocation from missing permission", async () => {
    const fetchTeam = vi
      .fn<TeamFetch>()
      .mockResolvedValueOnce(response("other", "test"))
      .mockResolvedValueOnce(response(connection.roomId, "production"))
      .mockResolvedValueOnce({ ok: false, status: 401, json: async () => null })
      .mockResolvedValueOnce({ ok: false, status: 403, json: async () => null });
    for (const issue of ["sessionExpired", "unavailable", "sessionExpired", "unavailable"]) {
      await expect(recallTeamMemory(fetchTeam, connection, input)).rejects.toThrow(issue);
    }
  });
});
