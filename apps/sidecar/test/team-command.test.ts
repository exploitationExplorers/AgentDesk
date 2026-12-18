import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vite-plus/test";
import { matchTeamWorkers, teamRepositories } from "@agentdesk/shared";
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
