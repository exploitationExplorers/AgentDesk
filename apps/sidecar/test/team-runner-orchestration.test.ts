import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  matchTeamSteps,
  TeamClaim,
  TeamDetail,
  TeamTask,
  teamRepositories,
} from "@agentdesk/shared";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";

const dirs: string[] = [];

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("multi-member cross-repo runner capabilities, reassignment and handoff", () => {
  it("registers capabilities, matches by repo/load/heartbeat, replaces offline worker and links handoff to message", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agentdesk-runner-orch-"));
    dirs.push(dir);
    const db = openDatabase(dir);
    const service = new TeamService(db.db);
    const app = createTeamApp(service, { adminKey: "k".repeat(32) });

    const repoA = "https://example.test/frontend.git";
    const repoB = "https://example.test/backend.git";
    const owner = await service.create({
      name: "Cross-Repo Delivery",
      goal: "Align API and UI across repositories",
      ownerName: "Owner Lin",
      repository: repoA,
      baseRevision: "1".repeat(40),
    });

    const api = (token: string, path: string, method = "GET", body?: unknown) =>
      app.request(`/team-api/v1${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });

    // Add second repository (backend).
    const repoBRes = await api(owner.token, "/repositories", "POST", {
      name: "Backend API",
      repository: repoB,
      baseRevision: "2".repeat(40),
    });
    expect(repoBRes.status).toBe(201);
    const repoBBinding = (await repoBRes.json()) as { id: string };

    // Invite second member (Evan).
    const invite = (await (await api(owner.token, "/invites", "POST", {})).json()) as {
      code: string;
    };
    const member = (await (
      await api("", "/join", "POST", { code: invite.code, name: "Member Evan" })
    ).json()) as { token: string; member: { id: string } };

    // Pair Codex runner for Owner Lin and Claude runner for Member Evan.
    const pairA = (await (await api(owner.token, "/pairing-code", "POST", {})).json()) as {
      code: string;
    };
    const runnerA = (await (
      await api("", "/pair", "POST", { code: pairA.code, name: "Codex Local" })
    ).json()) as { token: string };

    const pairB = (await (await api(member.token, "/pairing-code", "POST", {})).json()) as {
      code: string;
    };
    const runnerB = (await (
      await api("", "/pair", "POST", { code: pairB.code, name: "Claude Local" })
    ).json()) as { token: string };

    // Both runners register capabilities via heartbeat claim.
    expect(
      (
        await api(runnerA.token, "/claim", "POST", {
          repository: repoA,
          capabilities: {
            runnerVersion: "0.1.4",
            protocolVersion: 1,
            executorKind: "codex",
            tools: ["typecheck", "vitest"],
            shareExecution: true,
          },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await api(runnerB.token, "/claim", "POST", {
          repository: repoB,
          capabilities: {
            runnerVersion: "0.1.4",
            protocolVersion: 1,
            executorKind: "claude",
            tools: ["pytest", "openapi-diff"],
            shareExecution: true,
          },
        })
      ).status,
    ).toBe(200);

    const detail = TeamDetail.parse(await (await api(owner.token, "/room")).json());
    const repos = teamRepositories(detail.room);
    const matched = matchTeamSteps(repos, detail.members, detail.tasks, Date.now());
    expect(matched.get(0)?.id).toBe(owner.member.id);
    expect(matched.get(1)?.id).toBe(member.member.id);
    expect(matched.get(0)?.workerCapabilities?.executorKind).toBe("codex");
    expect(matched.get(1)?.workerCapabilities?.executorKind).toBe("claude");

    // Capability filter excludes workers lacking the required tool (never invents workers).
    const filtered = matchTeamSteps(repos, detail.members, detail.tasks, Date.now(), {
      requiredTool: "nonexistent-tool",
    });
    expect(filtered.size).toBe(0);

    // Post requirement in project chat and create cross-repo plan linked to sourceMessageId.
    const msg = (await (
      await api(owner.token, "/messages", "POST", {
        requestId: randomUUID(),
        content: "Align checkout contract across frontend and backend, then hand off to ops.",
      })
    ).json()) as { id: string };

    const planRes = await api(owner.token, "/task-plans", "POST", {
      requestId: randomUUID(),
      sourceMessageId: msg.id,
      assignments: [
        {
          title: "Update backend API contract",
          instructions: "Add versioned checkout field.",
          assigneeId: member.member.id,
          repositoryId: repoBBinding.id,
          kind: "develop",
          dependsOn: [],
          acceptance: ["API unit tests pass"],
          prerequisitePositions: [],
        },
        {
          title: "Update frontend checkout client",
          instructions: "Consume new checkout field.",
          assigneeId: owner.member.id,
          repositoryId: "primary",
          kind: "develop",
          dependsOn: [],
          acceptance: ["Unit tests pass"],
          prerequisitePositions: [0],
        },
        {
          title: "Run frontend integration regression",
          instructions: "Verify checkout end-to-end before ops handoff.",
          assigneeId: owner.member.id,
          repositoryId: "primary",
          kind: "integrate",
          dependsOn: [],
          acceptance: ["Integration test passes"],
          prerequisitePositions: [1],
        },
      ],
    });
    expect(planRes.status).toBe(201);
    const [backendTask, frontendTask, integrateTask] = TeamTask.array().parse(await planRes.json());

    // Member Evan accepts and claims backend task, delivers commit SHA, and old lease is invalidated.
    await api(member.token, `/tasks/${backendTask!.id}/control`, "POST", { action: "accept" });
    const leaseB = TeamClaim.parse(
      await (await api(runnerB.token, "/claim", "POST", { repository: repoB })).json(),
    );
    const shaB = "a".repeat(40);
    const submitB = await api(runnerB.token, `/tasks/${backendTask!.id}/submit`, "POST", {
      lease: leaseB.lease,
      delivery: {
        revision: shaB,
        summary: "Added versioned checkout field",
        checks: [{ name: "pytest", exitCode: 0 }],
      },
    });
    expect(submitB.status).toBe(200);
    // Reusing the consumed lease fails with 409 Conflict.
    const staleProgress = await api(runnerB.token, `/tasks/${backendTask!.id}/progress`, "POST", {
      lease: leaseB.lease,
      progress: "stale heartbeat",
    });
    expect(staleProgress.status).toBe(409);

    // Owner approves backend delivery bound to exact attempt + SHA.
    const approveB = await api(owner.token, `/tasks/${backendTask!.id}/review`, "POST", {
      action: "approve",
      note: "Verified backend SHA and checks",
      expectedDelivery: { attempt: 1, revision: shaB },
    });
    expect(approveB.status).toBe(200);

    // Simulate offline replacement: owner reassigns queued frontend task to Evan, then back to Owner Lin.
    const reassigned = TeamTask.parse(
      await (
        await api(owner.token, `/tasks/${frontendTask!.id}/reassign`, "POST", {
          assigneeId: member.member.id,
          note: "Replacing temporarily offline worker",
        })
      ).json(),
    );
    expect(reassigned.assigneeId).toBe(member.member.id);
    expect(reassigned.status).toBe("queued");

    // Reassign back to Owner Lin so Codex runner executes & completes integration handoff.
    await api(owner.token, `/tasks/${frontendTask!.id}/reassign`, "POST", {
      assigneeId: owner.member.id,
      note: "Codex runner back online",
    });
    await api(owner.token, `/tasks/${frontendTask!.id}/control`, "POST", { action: "accept" });
    const leaseA = TeamClaim.parse(
      await (await api(runnerA.token, "/claim", "POST", { repository: repoA })).json(),
    );
    const snapshot = await api(runnerA.token, `/tasks/${frontendTask!.id}/memory`, "POST", {
      lease: leaseA.lease,
    });
    expect(await snapshot.json()).toMatchObject({
      roomId: owner.room.id,
      taskId: frontendTask!.id,
      attempt: 1,
      handoffs: [
        {
          taskId: backendTask!.id,
          revision: shaB,
          summary: "Added versioned checkout field",
          environment: "development",
        },
      ],
    });
    const shaA = "b".repeat(40);
    await api(runnerA.token, `/tasks/${frontendTask!.id}/submit`, "POST", {
      lease: leaseA.lease,
      delivery: {
        revision: shaA,
        summary: "Frontend integrated with backend contract",
        checks: [{ name: "vitest", exitCode: 0 }],
      },
    });

    // Owner approves frontend develop, then runs integration task to register operations handoff.
    const approveFrontend = await api(owner.token, `/tasks/${frontendTask!.id}/review`, "POST", {
      action: "approve",
      note: "Frontend unit checks verified",
      expectedDelivery: { attempt: 1, revision: shaA },
    });
    expect(approveFrontend.status).toBe(200);

    await api(owner.token, `/tasks/${integrateTask!.id}/control`, "POST", { action: "accept" });
    const leaseInt = TeamClaim.parse(
      await (await api(runnerA.token, "/claim", "POST", { repository: repoA })).json(),
    );
    expect(
      (
        await api(runnerA.token, `/tasks/${integrateTask!.id}/memory`, "POST", {
          lease: leaseInt.lease,
        })
      ).status,
    ).toBe(403);
    const shaInt = "c".repeat(40);
    await api(runnerA.token, `/tasks/${integrateTask!.id}/submit`, "POST", {
      lease: leaseInt.lease,
      delivery: {
        revision: shaInt,
        summary: "Integration suite passed",
        checks: [{ name: "e2e", exitCode: 0 }],
      },
    });
    const approveInt = await api(owner.token, `/tasks/${integrateTask!.id}/review`, "POST", {
      action: "approve",
      note: "Ready for test environment configuration",
      expectedDelivery: { attempt: 1, revision: shaInt },
      operationsHandoff: {
        environment: "test",
        interfaceVersion: "v2.1.0",
        instructions: "Update project goal after verifying test checkout.",
      },
    });
    expect(approveInt.status).toBe(200);

    const opRes = await api(owner.token, "/operations", "POST", {
      requestId: randomUUID(),
      sourceMessageId: msg.id,
      tool: "project.goal.update",
      value: "Checkout v2.1.0 aligned and verified in test",
    });
    expect(opRes.status).toBe(201);
    const opsForMsg = (await (
      await api(owner.token, `/operations?sourceMessageId=${msg.id}`)
    ).json()) as { items: Array<{ sourceMessageId?: string; status: string }> };
    expect(opsForMsg.items).toHaveLength(1);
    expect(opsForMsg.items[0]?.sourceMessageId).toBe(msg.id);
    // Still pending explicit owner approval — dev acceptance alone does NOT execute ops writes!
    expect(opsForMsg.items[0]?.status).toBe("pending");

    db.close();
  });
});
