import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { type TeamDelivery } from "@agentdesk/shared";
import { openDatabase } from "../../sidecar/src/db/client";
import { TeamService } from "../../sidecar/src/services/team";
import { createTeamApp } from "../../sidecar/src/team-app";
import { registerTeamDelivery } from "../src/team/delivery.js";
import { cliTranslation } from "../src/i18n/i18n.js";

const delivery: TeamDelivery = {
  revision: "b".repeat(40),
  summary: "Add order status",
  checks: [{ name: "Order API tests", exitCode: 0 }],
};
const teamText = cliTranslation("team-command");

async function setupDelivery(context: TestContext) {
  const database = openDatabase(":memory:");
  context.after(() => database.close());
  const service = new TeamService(database.db);
  const owner = await service.create({
    name: "Orders",
    ownerName: "Owner",
    goal: "Track orders",
    repository: "https://example.com/team/orders.git",
    baseRevision: "a".repeat(40),
  });
  const ownerActor = await service.authenticate(owner.token);
  const invite = await service.invite(ownerActor);
  const member = await service.join({ code: invite.code, name: "Developer" });
  const memberActor = await service.authenticate(member.token);
  const pairing = await service.pairCode(memberActor);
  const agent = await service.pair({ code: pairing.code, name: "Runner" });
  const agentActor = await service.authenticate(agent.token);
  const task = await service.createTask(ownerActor, {
    title: "Order status",
    instructions: "Add status to order API",
    assigneeId: member.member.id,
    acceptance: ["Tests pass"],
  });
  await service.control(memberActor, task.id, { action: "accept" });
  const claim = await service.claim(agentActor, {});
  assert.ok(claim);
  const app = createTeamApp(service, { adminKey: "unused" });
  return {
    service,
    ownerActor,
    memberActor,
    agentActor,
    claim,
    app,
    connection: {
      server: "https://team.example.com",
      token: agent.token,
      roomId: owner.room.id,
      memberId: member.member.id,
    },
  };
}

function loseResponse(): never {
  throw new TypeError("test transport disconnected");
}

for (const firstSubmitReachedServer of [true, false]) {
  test(`delivery recovery with the first request ${firstSubmitReachedServer ? "recorded" : "lost"}`, async (context) => {
    const { service, ownerActor, claim, app, connection } = await setupDelivery(context);
    const submitBodies: BodyInit[] = [];
    const requestMethods: string[] = [];
    context.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
      assert.equal(new Headers(options.headers).get("Authorization"), `Bearer ${connection.token}`);
      assert.ok(options.method);
      requestMethods.push(options.method);
      if (options.method === "GET") return app.request(url, options);
      assert.ok(options.body);
      submitBodies.push(options.body);
      if (firstSubmitReachedServer || submitBodies.length > 1) {
        const response = await app.request(url, options);
        assert.equal(response.status, 200);
        if (firstSubmitReachedServer) {
          await service.review(ownerActor, claim.task.id, { action: "approve", note: "Reviewed" });
        }
      }
      loseResponse();
    });

    await registerTeamDelivery(connection, claim, delivery, new AbortController().signal);
    assert.deepEqual(
      requestMethods,
      firstSubmitReachedServer ? ["POST", "GET"] : ["POST", "GET", "POST", "GET"],
    );
    assert.equal(new Set(submitBodies).size, 1);
    const room = await service.detail(ownerActor);
    assert.equal(room.tasks[0]?.status, firstSubmitReachedServer ? "approved" : "submitted");
    assert.deepEqual(room.tasks[0]?.delivery, delivery);
    assert.equal(
      room.messages.filter((message) => message.content.startsWith("任务交付：")).length,
      1,
    );
  });
}

test("delivery recovery cannot claim the same SHA from a newer attempt", async (context) => {
  const { service, ownerActor, memberActor, agentActor, claim, app, connection } =
    await setupDelivery(context);
  let sends = 0;
  const submit = (lease: string) => service.submit(agentActor, claim.task.id, { lease, delivery });
  context.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    if (options.method === "GET") return app.request(url, options);
    sends++;
    await service.control(memberActor, claim.task.id, { action: "stop" });
    await service.review(ownerActor, claim.task.id, { action: "retry", note: "Run again" });
    await service.control(memberActor, claim.task.id, { action: "accept" });
    const nextClaim = await service.claim(agentActor, {});
    assert.ok(nextClaim);
    await submit(nextClaim.lease);
    loseResponse();
  });
  await assert.rejects(
    registerTeamDelivery(connection, claim, delivery, new AbortController().signal),
    (error: Error) =>
      error.message ===
      teamText.translate("deliveryReceiptUnknown", {
        branch: claim.task.branch,
        revision: delivery.revision,
        attempt: claim.task.attempt,
      }),
  );
  assert.equal(sends, 1);
  assert.equal((await service.detail(ownerActor)).tasks[0]?.attempt, claim.task.attempt + 1);
});

test("delivery recovery does not replay on cancellation or revoked access", async (context) => {
  for (const cancelled of [true, false]) {
    await context.test(
      cancelled ? "cancelled locally" : "credentials revoked",
      async (scenario) => {
        const { service, ownerActor, claim, app, connection } = await setupDelivery(scenario);
        const controller = new AbortController();
        const requestMethods: string[] = [];
        scenario.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
          assert.ok(options.method);
          requestMethods.push(options.method);
          if (options.method === "GET") return app.request(url, options);
          if (cancelled) controller.abort();
          else await service.revoke(ownerActor, connection.memberId, true);
          loseResponse();
        });
        await assert.rejects(
          registerTeamDelivery(connection, claim, delivery, controller.signal),
          (error: Error) =>
            error.message ===
            teamText.translate("deliveryReceiptUnknown", {
              branch: claim.task.branch,
              revision: delivery.revision,
              attempt: claim.task.attempt,
            }),
        );
        assert.deepEqual(requestMethods, cancelled ? ["POST"] : ["POST", "GET"]);
        assert.equal((await service.detail(ownerActor)).tasks[0]?.delivery, undefined);
      },
    );
  }
});
