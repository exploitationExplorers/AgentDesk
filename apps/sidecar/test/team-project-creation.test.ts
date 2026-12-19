import { TeamProjectSetupGrant, TeamSession } from "@agentdesk/shared";
import { expect, it, vi } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { Collection } from "../src/db/collection";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";
import * as publicSource from "../src/services/public-fetch";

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

it("issues expiring creation grants only to admins and consumes a grant only on successful creation", async () => {
  const database = openDatabase(":memory:");
  const app = createTeamApp(new TeamService(database.db), { adminKey: admin });
  const fetchHead = vi.spyOn(publicSource, "fetchPublicSource");
  const post = (path: string, input: unknown, token?: string) =>
    app.request(`/team-api/v1${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(input),
    });
  try {
    expect((await post("/project-setup", {})).status).toBe(401);
    const grantResponse = await post("/project-setup", {}, admin);
    expect(grantResponse.status).toBe(201);
    const { code } = TeamProjectSetupGrant.parse(await grantResponse.json());
    const grants = new Collection<{ id: string; expiresAt: number }>(
      database.db,
      "team_project_setup",
    );
    const grant = grants.list()[0]!;
    expect(grant.id).not.toBe(code);
    expect(grant.expiresAt).toBeGreaterThan(Date.now());
    grants.put({ ...grant, expiresAt: Date.now() - 1 });
    const { baseRevision: _baseRevision, ...details } = project;
    const input = {
      code,
      project: { ...details, repository: "https://github.com/example/orders.git" },
    };
    const create = (value: typeof input) => post("/create/project-setup", value);
    expect((await create(input)).status).toBe(401);
    grants.put(grant);
    expect((await create({ ...input, project: details })).status).toBe(400);
    expect(fetchHead).not.toHaveBeenCalled();

    fetchHead.mockRejectedValueOnce(new Error("Upstream temporarily unavailable"));
    expect((await create(input)).status).toBe(502);
    fetchHead.mockResolvedValue({
      status: 200,
      text: JSON.stringify([{ sha: base }]),
      contentType: "application/json",
      headers: {},
    });
    const conflicting = {
      ...input,
      project: {
        ...input.project,
        additionalRepositories: [
          { name: "Duplicate", repository: input.project.repository, baseRevision: base },
        ],
      },
    };
    expect((await create(conflicting)).status).toBe(409);
    const responses = await Promise.all([create(input), create(input)]);
    expect(responses.map(({ status }) => status).sort()).toEqual([201, 401]);
    const created = responses.find(({ status }) => status === 201)!;
    expect(TeamSession.parse(await created.json()).room.baseRevision).toBe(base);
    expect(fetchHead).toHaveBeenCalledWith(
      "https://api.github.com/repos/example/orders/commits?per_page=1",
      expect.objectContaining({ maxRedirects: 0 }),
    );
    expect(grants.list()).toEqual([]);
    expect(new Collection<{ id: string }>(database.db, "team_rooms").list()).toHaveLength(1);
  } finally {
    fetchHead.mockRestore();
    database.close();
  }
});
