import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { parseCommand } from "../src/args.js";
import { checkNextSurface } from "../src/team/surface-checks.js";

test("routes only bound test observations to the local adapter and keeps team credentials local to the team client", async (context) => {
  const { positionals } = parseCommand([
    "team",
    "observe",
    "--runner-config",
    "observer.json",
    "--once",
  ]);
  assert.equal(positionals[0], "observe");
  const connection = {
    server: "https://team.example.test",
    roomId: randomUUID(),
    memberId: randomUUID(),
    token: randomUUID(),
  };
  const observer = {
    roomId: connection.roomId,
    skill: { entryId: randomUUID(), version: 1 },
    surface: "web",
    port: 18811,
  };
  const job = {
    id: randomUUID(),
    roomId: connection.roomId,
    operationId: randomUUID(),
    surface: "web",
    environment: "test",
    targetId: "entry-22",
    skill: observer.skill,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };
  const observation = {
    observedAt: new Date().toISOString(),
    position: 2,
    evidenceSha256: "b".repeat(64),
  };
  let reads = 0;
  let submissions = 0;
  context.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/next")) return Response.json(job);
    if (url.endsWith("/observe")) {
      assert.equal(url, "http://127.0.0.1:18811/observe");
      assert.equal(init.redirect, "error");
      assert.ok(!new Headers(init.headers).has("authorization"));
      assert.deepEqual(JSON.parse(String(init.body)), job);
      reads++;
      return Response.json(observation);
    }
    assert.equal(url, `${connection.server}/team-api/v1/operations/checks/result`);
    assert.deepEqual(JSON.parse(String(init.body)), {
      ...observation,
      id: job.id,
      surface: "web",
      operationId: job.operationId,
    });
    submissions++;
    return Response.json({ matches: true });
  });
  const signal = new AbortController().signal;
  await assert.rejects(checkNextSurface(connection, { ...observer, surface: "app" }, signal));
  await assert.rejects(
    checkNextSurface(connection, { ...observer, skill: { ...observer.skill, version: 2 } }, signal),
  );
  assert.equal(reads, 0);
  await checkNextSurface(connection, observer, signal);
  assert.equal(reads, 1);
  assert.equal(submissions, 1);
});
