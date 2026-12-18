import { TeamSession } from "@agentdesk/shared";
import { expect, it } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { Collection } from "../src/db/collection";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";

const base = "a".repeat(40);
const admin = "test-admin-" + "x".repeat(40);
const project = {
  name: "Orders",
  ownerName: "Owner",
  goal: "Verify project creation",
  repository: "https://git.example.test/orders.git",
  baseRevision: base,
};

it("creates independent project repository bindings and rejects a duplicate before persisting the project", async () => {
  const db = openDatabase(":memory:");
  const service = new TeamService(db.db);
  try {
    const backend = {
      name: "Backend",
      repository: "https://example.com/backend.git",
      baseRevision: base,
    };
    const app = createTeamApp(service, { adminKey: admin });
    function create(input: object, token = admin) {
      return app.request("/team-api/v1/create", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
    }
    const rooms = new Collection<{ id: string }>(db.db, "team_rooms");
    const credentials = new Collection<{ id: string }>(db.db, "team_credentials");
    const invalid = await create({
      ...project,
      additionalRepositories: [backend, { ...backend, repository: `${backend.repository}/` }],
    });
    expect(invalid.status).toBe(409);
    expect(rooms.list()).toEqual([]);
    expect(credentials.list()).toEqual([]);
    expect((await create(project, "unauthorized")).status).toBe(401);
    const input = { ...project, additionalRepositories: [backend] };
    const results = await Promise.all([create(input), create(input)]);
    expect(results.map((result) => result.status)).toEqual([201, 201]);
    const [first, second] = await Promise.all(
      results.map(async (result) => TeamSession.parse(await result.json())),
    );
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (!first || !second) throw new Error("Expected two projects");
    expect(first.room.id).not.toBe(second.room.id);
    expect(first.member.id).not.toBe(second.member.id);
    expect(first.room.additionalRepositories).toMatchObject([backend]);
    expect(second.room.additionalRepositories).toMatchObject([backend]);
    expect(first.room.additionalRepositories?.[0]?.id).not.toBe(
      second.room.additionalRepositories?.[0]?.id,
    );
  } finally {
    db.close();
  }
});
