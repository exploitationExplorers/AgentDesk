import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vite-plus/test";
import { buildModel, type CompleteOptions } from "@agentdesk/agent-core";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { TeamCommandPlanner } from "../src/services/team-command-planner";

it("limits planning to the owner, current room and explicitly selected reviewed knowledge", async () => {
  const database = openDatabase(":memory:");
  try {
    const team = new TeamService(database.db);
    const create = async (name: string) => {
      const session = await team.create({
        name,
        ownerName: "Owner",
        goal: "Checkout",
        repository: "https://example.test/web.git",
        baseRevision: "b".repeat(40),
      });
      return team.authenticate(session.token);
    };
    const owner = await create("Market");
    const other = await create("Another shop");
    const member = await team.authenticate(
      (await team.join({ code: (await team.invite(owner)).code, name: "Member" })).token,
    );
    const message = await team.message(member, {
      requestId: randomUUID(),
      content: "Checkout shipping address",
    });
    const input = { sourceMessageId: message.id, includeKnowledge: true };
    const provider = {
      id: "plan",
      name: "plan",
      api: "openai-completions" as const,
      baseUrl: "https://example.test",
    };
    const resolve = vi.fn(async () => ({
      providerId: provider.id,
      providerName: provider.name,
      apiKey: "fixture",
      model: buildModel(provider, "model"),
    }));
    let output: unknown = { kind: "clarify", question: "Which address?" };
    const prompts: string[] = [];
    const planner = new TeamCommandPlanner(team, resolve, async (options: CompleteOptions) => {
      prompts.push(String(options.prompt));
      return { text: JSON.stringify(output), stopReason: "stop" };
    });
    const signal = new AbortController().signal;
    const propose = () => planner.propose(owner, input, signal);
    await expect(planner.propose(member, input, signal)).rejects.toThrow();
    await expect(planner.propose(other, input, signal)).rejects.toThrow();
    await expect(planner.propose({ ...owner, kind: "agent" }, input, signal)).rejects.toThrow();
    await expect(
      planner.propose({ ...owner, deviceId: randomUUID() }, input, signal),
    ).rejects.toThrow();
    expect(resolve).not.toHaveBeenCalled();
    const draft = {
      title: "Checkout",
      content: "Checkout shipping address must preserve the postal code.",
      source: "Checkout.md",
    };
    const entry = await team.knowledge.create(owner, draft);
    expect((await propose()).references).toEqual([]);
    await team.knowledge.approve(owner, entry.id, {
      version: 1,
      expectedLatestVersion: 1,
      expectedReviewCount: 0,
    });
    await planner.propose(owner, { ...input, includeKnowledge: false }, signal);
    expect(prompts.join("")).not.toContain("postal code");
    expect((await propose()).references[0]?.version).toBe(1);
    expect(prompts.at(-1)).toContain("postal code");
    const step = {
      title: "Update shipping form",
      instructions: "Preserve postal code",
      acceptance: ["Regression test passes"],
      repositoryId: "primary",
      prerequisitePositions: [],
    };
    output = {
      kind: "development",
      steps: [step, { ...step, title: "Verify", prerequisitePositions: [0] }],
    };
    expect((await propose()).proposal).toEqual(output);
    for (const invalid of [
      { ...step, assigneeId: "invented" },
      { ...step, repositoryId: "unknown" },
      { ...step, prerequisitePositions: [0] },
    ]) {
      output = { kind: "development", steps: [invalid] };
      await expect(propose()).rejects.toThrow("TEAM_PLAN_INVALID");
    }
    output = {
      kind: "operation",
      operation: {
        tool: "record.image.update",
        targetId: "x",
        value: "https://example.test/a.png",
      },
    };
    await expect(propose()).rejects.toThrow("TEAM_PLAN_INVALID");
    output = {
      kind: "operation",
      operation: { tool: "project.goal.update", value: "Improve checkout" },
    };
    expect((await propose()).proposal).toEqual(output);
    expect((await team.detail(owner)).tasks).toHaveLength(0);
    expect((await team.operations.list(owner)).items).toHaveLength(0);
    expect((await team.detail(owner)).room.goal).toBe("Checkout");
  } finally {
    database.close();
  }
});
