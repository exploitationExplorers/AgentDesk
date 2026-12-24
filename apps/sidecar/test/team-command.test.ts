import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vite-plus/test";
import { matchTeamSteps, matchTeamWorkers, teamRepositories } from "@agentdesk/shared";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";

it("routes by repository, rejects a stale batch atomically and replays a committed plan after disconnect", async () => {
  const database = openDatabase(":memory:");
  const service = new TeamService(database.db);
  const primary = "https://example.test/client.git";
  const backend = "https://example.test/api.git";
  const baseRevision = "a".repeat(40);
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const session = await service.create({
      ownerName: "Owner",
      name: "Launch",
      goal: "Publish a catalog",
      repository: primary,
      baseRevision,
      additionalRepositories: [{ name: "API", repository: backend, baseRevision }],
    });
    const owner = await service.authenticate(session.token);
    const member = await service.join({
      code: (await service.invite(owner)).code,
      name: "Developer",
    });
    const colleague = await service.authenticate(member.token);
    async function connect(actor: typeof owner, name: string) {
      const paired = await service.pair({ code: (await service.pairCode(actor)).code, name });
      return service.authenticate(paired.token);
    }
    const flexible = await connect(owner, "Codex");
    const frontend = await connect(colleague, "Gemini");
    await service.claim(flexible, { repository: primary });
    await service.claim(flexible, { repository: backend });
    await service.claim(frontend, { repository: primary });
    const message = await service.message(colleague, {
      content: "Sync catalog",
      requestId: randomUUID(),
    });
    const team = await service.detail(owner);
    const repos = teamRepositories(team.room);
    const matches = matchTeamWorkers(repos, team.members, [], Date.now());
    expect([...matches.values()].map((member) => member.executor)).toEqual(["Codex", "Gemini"]);
    const plan = {
      requestId: randomUUID(),
      sourceMessageId: message.id,
      assignments: repos.map((repo) => ({
        repositoryId: repo.id,
        assigneeId: matches.get(repo.id)?.id,
        matchedExecutor: matches.get(repo.id)?.executor,
        title: repo.name,
        instructions: message.content,
        acceptance: ["Coverage"],
      })),
    };
    await expect(service.confirmTaskPlan(colleague, plan)).rejects.toThrow();
    vi.setSystemTime(Date.now() + 16000);
    await service.claim(frontend, { repository: primary });
    await expect(service.confirmTaskPlan(owner, plan)).rejects.toThrow("TEAM_WORKER_CHANGED");
    expect((await service.detail(owner)).tasks).toHaveLength(0);
    await service.claim(flexible, { repository: backend });
    const tasks = await service.confirmTaskPlan(owner, plan);
    expect(tasks.map((task) => task.assigneeId)).toEqual([member.member.id, session.member.id]);
    expect(await service.claim(frontend, { repository: primary })).toBeNull();
    vi.setSystemTime(Date.now() + 16000);
    expect(await service.confirmTaskPlan(owner, plan)).toEqual(tasks);
    expect((await service.detail(owner)).tasks).toHaveLength(2);
  } finally {
    vi.useRealTimers();
    database.close();
  }
});

it("binds checks to the right checkout and gates downstream work on a reviewed delivery", async () => {
  const database = openDatabase(":memory:");
  try {
    const service = new TeamService(database.db);
    const web = "https://example.test/web.git";
    const api = "https://example.test/api.git";
    const baseRevision = "e".repeat(40);
    const session = await service.create({
      ownerName: "Owner",
      name: "Shop",
      goal: "Checkout",
      repository: web,
      baseRevision,
      additionalRepositories: [{ name: "API", repository: api, baseRevision }],
    });
    const owner = await service.authenticate(session.token);
    const member = await service.authenticate(
      (await service.join({ code: (await service.invite(owner)).code, name: "Developer" })).token,
    );
    async function pair(actor: typeof owner, name: string) {
      return service.authenticate(
        (await service.pair({ code: (await service.pairCode(actor)).code, name })).token,
      );
    }
    const worker = await pair(member, "Backend");
    const client = await pair(owner, "Frontend");
    const heartbeat = (repository: string, tool: string) => ({
      repository,
      capabilities: { runnerVersion: "1", executorKind: "custom", tools: [tool] },
    });
    await service.claim(worker, heartbeat(api, "pytest"));
    await service.claim(worker, heartbeat(web, "eslint"));
    await service.claim(client, heartbeat(web, "vitest"));
    const message = await service.message(owner, {
      content: "Update contract and client",
      requestId: randomUUID(),
    });
    const detail = await service.detail(owner);
    const repositories = teamRepositories(detail.room).reverse();
    const checks = ["pytest", "vitest"];
    const matches = matchTeamSteps(repositories, detail.members, [], Date.now(), (position) => ({
      requiredTool: checks[position],
    }));
    expect(matches.get(0)?.id).toBe(member.memberId);
    expect(matches.get(1)?.id).toBe(owner.memberId);
    expect(
      matchTeamSteps(repositories, detail.members, [], Date.now(), { requiredTool: "pytest" }).has(
        1,
      ),
    ).toBe(false);
    const plan = {
      requestId: randomUUID(),
      sourceMessageId: message.id,
      assignments: repositories.map((repo, position) => ({
        title: repo.name,
        instructions: message.content,
        acceptance: ["Tests pass"],
        repositoryId: repo.id,
        assigneeId: matches.get(position)?.id,
        matchedExecutor: matches.get(position)?.executor,
        requiredCheck: checks[position],
        prerequisitePositions: position ? [0] : [],
      })),
    };
    await service.claim(client, heartbeat(web, "lint"));
    await expect(service.confirmTaskPlan(owner, plan)).rejects.toThrow("TEAM_WORKER_CHANGED");
    expect((await service.detail(owner)).tasks).toHaveLength(0);
    await service.claim(client, heartbeat(web, "vitest"));
    const [upstream, downstream] = await service.confirmTaskPlan(owner, plan);
    await service.control(owner, downstream!.id, { action: "accept" });
    await service.control(member, upstream!.id, { action: "accept" });
    expect(await service.claim(worker, { repository: api })).toBeNull();
    const submit = async (name: string) => {
      const lease = await service.claim(worker, heartbeat(api, "pytest"));
      await service.submit(worker, upstream!.id, {
        lease: lease!.lease,
        delivery: {
          revision: "a".repeat(40),
          summary: "Changed contract",
          checks: [{ name, exitCode: 0 }],
        },
      });
    };
    const approve = () =>
      service.review(owner, upstream!.id, { action: "approve", note: "Checked delivery" });
    await submit("lint");
    await expect(approve()).rejects.toThrow();
    await service.review(owner, upstream!.id, { action: "revise", note: "Run pytest" });
    await service.control(member, upstream!.id, { action: "accept" });
    await submit("pytest");
    expect(await service.claim(client, heartbeat(web, "vitest"))).toBeNull();
    await approve();
    const next = await service.claim(client, heartbeat(web, "vitest"));
    expect(next?.task.id).toBe(downstream!.id);
    expect(next?.task).not.toHaveProperty("requiredCheck");
    expect(next?.dependencies[0]).not.toHaveProperty("requiredCheck");
    expect((await service.detail(client)).tasks[0]).not.toHaveProperty("requiredCheck");
    expect((await service.detail(owner)).tasks[0]?.requiredCheck).toBe("pytest");
    expect(next?.dependencies[0]?.delivery?.checks[0]?.name).toBe("pytest");
  } finally {
    database.close();
  }
});

it("pins parallel work to individual connections through retries, revocation and reassignment", async () => {
  const database = openDatabase(":memory:");
  try {
    const service = new TeamService(database.db);
    const session = await service.create({
      ownerName: "Lead",
      name: "Shop",
      goal: "Checkout",
      repository: "https://example.test/web.git",
      baseRevision: "a".repeat(40),
    });
    const owner = await service.authenticate(session.token);
    async function connect(name: string) {
      const { code } = await service.pairCode(owner);
      return service.authenticate((await service.pair({ code, name })).token);
    }
    const api = await connect("Codex");
    const web = await connect("Gemini");
    const heartbeat = (tool: string) => ({
      capabilities: { runnerVersion: "1", executorKind: "custom", tools: [tool, "unit"] },
    });
    await service.claim(api, heartbeat("api"));
    await service.claim(web, heartbeat("web"));
    const source = await service.message(owner, {
      requestId: randomUUID(),
      content: "Align checkout",
    });
    const detail = await service.detail(owner);
    const [repository] = teamRepositories(detail.room);
    const matches = matchTeamSteps(
      [repository!, repository!],
      detail.members,
      [],
      Date.now(),
      (position) => ({ requiredTool: position ? "unit" : "api" }),
    );
    expect(matches.get(0)?.assignedConnectionId).toBe(api.connectionId);
    expect(matches.get(1)?.assignedConnectionId).toBe(web.connectionId);
    const assignments = [0, 1].map((position) => ({
      assigneeId: owner.memberId,
      title: `Part ${position}`,
      instructions: source.content,
      acceptance: ["Pass"],
      requiredCheck: "unit",
      matchedExecutor: matches.get(position)?.executor,
      assignedConnectionId: matches.get(position)?.assignedConnectionId,
    }));
    const plan = { requestId: randomUUID(), sourceMessageId: source.id, assignments };
    const notifications: number[] = [];
    const unsubscribe = service.chat.subscribe(owner.roomId, () => notifications.push(1));
    await expect(
      service.confirmTaskPlan(owner, {
        ...plan,
        assignments: [
          assignments[0],
          { ...assignments[1], assignedConnectionId: api.connectionId },
        ],
      }),
    ).rejects.toThrow("TEAM_WORKER_CHANGED");
    expect(notifications).toHaveLength(0);
    const [first, second] = await service.confirmTaskPlan(owner, plan);
    await service.confirmTaskPlan(owner, plan);
    expect(notifications).toHaveLength(1);
    unsubscribe();
    for (const task of [first!, second!])
      await service.control(owner, task.id, { action: "accept" });
    const frontend = await service.claim(web, heartbeat("web"));
    expect(frontend?.task.id).toBe(second!.id);
    expect(frontend?.task).not.toHaveProperty("assignedConnectionId");
    const backend = await service.claim(api, heartbeat("api"));
    expect(backend?.task.id).toBe(first!.id);
    await service.submit(web, second!.id, {
      lease: frontend!.lease,
      delivery: {
        revision: "c".repeat(40),
        summary: "Layout",
        checks: [{ name: "unit", exitCode: 0 }],
      },
    });
    await service.review(owner, second!.id, { action: "revise", note: "Improve layout" });
    await service.control(owner, second!.id, { action: "accept" });
    await service.connections.revoke(owner, web.connectionId!);
    const replacement = await connect("Gemini");
    expect(await service.claim(replacement, heartbeat("web"))).toBeNull();
    expect((await service.detail(owner)).tasks[1]?.status).toBe("blocked");
    await expect(service.control(owner, second!.id, { action: "retry" })).rejects.toThrow(
      "TEAM_WORKER_CHANGED",
    );
    await expect(
      service.reassignTask(owner, second!.id, {
        assigneeId: owner.memberId,
        assignedConnectionId: web.connectionId,
      }),
    ).rejects.toThrow("TEAM_WORKER_CHANGED");
    const rerouted = await service.reassignTask(owner, second!.id, {
      assigneeId: owner.memberId,
      assignedConnectionId: replacement.connectionId,
    });
    expect(rerouted.assignedConnectionId).toBe(replacement.connectionId);
    expect(await service.claim(replacement, heartbeat("web"))).toBeNull();
    await service.control(owner, second!.id, { action: "accept" });
    expect((await service.claim(replacement, heartbeat("web")))?.task.attempt).toBe(2);
  } finally {
    database.close();
  }
});
