import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Always launch a fresh instance. Never accept a target URL or credentials from the host.
const args = process.argv.slice(2);
const mobile = args.at(-1) === "--mobile";
if (mobile) args.pop();
assert.ok(
  args.length <= 1 && !args[0]?.startsWith("--"),
  "Usage: verify-release.mjs [release] [--mobile]",
);
const release = await realpath(args[0] ?? "apps/sidecar/dist-team");
const root = await mkdtemp(join(tmpdir(), "agentdesk-team-verify-"));
const key = randomUUID();
const password = randomUUID();
const username = "release.owner";
const keyFile = join(root, "admin");
const origin = "https://team-preview.invalid";
let host;
let base;
let cookie;
const api = "/team-api/v1";
const graph = "/memory/graph?environment=development";

async function start() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  base = "http://127.0.0.1:" + port;
  host = spawn(process.execPath, [join(release, "team.mjs")], {
    cwd: release,
    stdio: ["ignore", "pipe", "ignore"],
    env: {
      NODE_ENV: "production",
      TEAM_PORT: String(port),
      TEAM_PUBLIC_ORIGIN: origin,
      TEAM_WEB_ROOT: join(release, "web"),
      TEAM_ADMIN_KEY_FILE: keyFile,
      TEAM_DATA_DIR: join(root, "data"),
    },
  });
  // A different process taking the port must never receive the admin key.
  const [first] = await once(host.stdout, "data", { signal: AbortSignal.timeout(15000) });
  assert.ok(first.toString().includes("[team] listening on 127.0.0.1:" + port));
  const health = await request("/health");
  assert.equal(health.service, "agentdesk-team");
}

async function stop() {
  if (!host || host.exitCode !== null || host.signalCode !== null) return;
  const exit = once(host, "exit");
  host.kill("SIGTERM");
  const timer = setTimeout(() => host.kill("SIGKILL"), 8000);
  try {
    const [code] = await exit;
    assert.equal(code, 0);
  } finally {
    clearTimeout(timer);
  }
}

async function request(path, token, body, status, extra = {}) {
  const portal = path.startsWith(api + "/auth/portal/");
  const response = await fetch(base + path, {
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(portal ? { "X-Team-Portal": "1", ...(cookie ? { Cookie: cookie } : {}) } : {}),
      ...extra,
    },
  });
  assert.ok(status ? response.status === status : response.ok, path + " HTTP " + response.status);
  if (portal && response.headers.has("set-cookie")) {
    const value = response.headers.get("set-cookie");
    if (path.endsWith("/leave")) {
      assert.ok(/max-age=0/i.test(value));
      cookie = undefined;
    } else {
      assert.ok(/httponly/i.test(value) && /samesite=strict/i.test(value));
      cookie = value.split(";")[0];
    }
  }
  if (!response.ok) {
    await response.body?.cancel();
    return;
  }
  if (response.headers.get("content-type")?.includes("application/json")) return response.json();
  return response.text();
}

async function openStream(path, token) {
  const response = await fetch(base + api + path, {
    redirect: "error",
    signal: AbortSignal.timeout(20000),
    headers: { Origin: origin, Accept: "text/event-stream", Authorization: "Bearer " + token },
  });
  assert.equal(response.status, 200);
  assert.ok(response.headers.get("content-type")?.startsWith("text/event-stream"));
  const reader = response.body.getReader();
  assert.equal((await reader.read()).done, false);
  return reader;
}

async function verifyMobile() {
  const html = await request("/mobile/");
  const entry = html.match(/src="(\/mobile\/_expo\/static\/js\/web\/[^"]+\.js)"/)?.[1];
  assert.ok(entry, "Missing mobile bundle");
  const bundle = await request(entry);
  // Metro writes literal URLs for exported images and fonts. Archivers that omit
  // dot directories can lose the .pnpm subtree even when the entry JS loads.
  const assets = new Set(
    Array.from(
      bundle.matchAll(/["'](\/mobile\/assets\/[^"'\\\s?#]+\.(?:png|ttf))["']/g),
      (m) => m[1],
    ),
  );
  assert.ok(
    [...assets].some((path) => path.endsWith(".ttf")),
    "No mobile font reference",
  );
  assert.ok(
    [...assets].some((path) => path.endsWith(".png")),
    "No mobile image reference",
  );
  for (const path of assets) {
    assert.equal(new URL(base + path).pathname, path);
    const response = await fetch(base + path, {
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(response.status, 200, "Missing mobile asset: " + path);
    const bytes = Buffer.from(await response.arrayBuffer());
    const magic = path.endsWith(".png") ? "89504e47" : "00010000";
    assert.equal(bytes.subarray(0, 4).toString("hex"), magic, "Invalid mobile asset: " + path);
  }
  assert.equal(await request("/mobile/approval"), html);
  for (const path of ["/mobile/metadata.json", entry + ".map", "/mobile/assets/private.html"])
    await request(path, undefined, undefined, 404);
  console.info(
    "PASS mobile entry, approval deep link, restricted paths and %d linked assets",
    assets.size,
  );
}

async function dispatchWork(owner) {
  const credentials = await request(api + "/auth/provision", owner.token, {
    role: "operations",
    displayName: "验收运营",
  });
  const login = await request(api + "/auth/login", undefined, {
    username: credentials.username,
    password: credentials.initialPassword,
  });
  const staff = login.sessions.find((s) => s.room.id === owner.room.id);
  assert.ok(staff?.member.businessRole === "operations");
  await request(
    api + "/auth/provision",
    staff.token,
    { role: "operations", displayName: "越权" },
    403,
  );
  await request(api + "/mobile-approvals", staff.token, undefined, 403);
  const { code } = await request(api + "/pairing-code", staff.token, {});
  const agent = await request(api + "/pair", undefined, { name: "验收连接", code }, 201);
  const scope = {
    roomId: owner.room.id,
    memberId: staff.member.id,
    connectionId: agent.connectionId,
  };
  const work = api + "/operations/work";
  const board = () => request(work + "?dispatch=1", staff.token);
  await request(work + "/check", staff.token, scope, 403);
  await request(work + "/check", agent.token, scope);
  await request(work + "?dispatch=1", agent.token, undefined, 403);
  const job = { kind: "script", brief: "新手体验日短片" };
  await request(work, staff.token, { requestId: randomUUID(), job }, 201);
  const { id, revision } = await request(
    work,
    staff.token,
    {
      requestId: randomUUID(),
      job,
      assignTo: agent.connectionId,
    },
    201,
  );
  const visible = await request(work, agent.token);
  assert.deepEqual(
    visible.items.map((item) => item.id),
    [id],
  );
  const pickup = (input, status) => request(work + "/pickup", agent.token, input, status);
  const target = { ...scope, id, revision };
  const { pickupId } = await pickup(target);
  assert.ok(pickupId);
  assert.equal((await board()).dispatch.pickups.length, 0);
  const confirm = { ...target, pickupId };
  const received = await pickup(confirm);
  assert.ok(received.receivedAt);
  console.info("PASS operations permissions, scoped queue and two-phase pickup");

  // Use the original assignment after restart to exercise real on-disk acknowledgement state.
  return async (reviewer) => {
    const restored = await board();
    assert.equal(restored.items.length, 2);
    assert.deepEqual(restored.dispatch.pickups, [
      { id, revision, connectionId: agent.connectionId, receivedAt: received.receivedAt },
    ]);
    assert.equal((await pickup(confirm)).receivedAt, received.receivedAt);
    const decision = work + "/" + id + "/decision";
    const draft = { action: "draft", revision, draft: "握杆特写" };
    const review = await request(decision, agent.token, draft);
    assert.equal(review.status, "review");
    assert.equal((await request(decision, agent.token, draft)).revision, review.revision);
    await pickup(confirm, 409);
    const approve = { action: "approve", revision: review.revision };
    for (const token of [agent.token, staff.token]) await request(decision, token, approve, 403);
    const change = await request(decision, reviewer.token, {
      action: "return",
      revision: review.revision,
      reason: "补充安全提示",
    });
    assert.equal((await board()).dispatch.pickups.length, 0);
    const retry = { ...target, revision: change.revision };
    await pickup({ ...retry, pickupId }, 409);
    const pending = await pickup(retry);
    assert.ok(pending.pickupId && pending.pickupId !== pickupId);
    await request(api + "/connections/" + agent.connectionId + "/revoke", reviewer.token, {});
    await pickup({ ...retry, pickupId: pending.pickupId }, 401);
    assert.deepEqual((await board()).dispatch, { checks: [], pickups: [] });
    console.info(
      "PASS pickup recovery, duplicate and stale requests, review isolation and revocation",
    );
  };
}

async function verify() {
  if (mobile) await verifyMobile();
  const html = await request("/team/");
  const js = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(js && (await request(js)).length > 100);
  for (const path of ["/api/team/local-agents", "/welcome/", "/api/health", "/api/memory"])
    await request(path, undefined, undefined, 404);
  await request(api + "/room", undefined, undefined, 401);
  await request(api + "/project-setup", undefined, {}, 403, { Origin: "https://other.invalid" });
  console.info("PASS assets, public route isolation, anonymous and cross-origin denial");
  const { code } = await request(api + "/project-setup", key, {}, 201);
  const access = await request(api + "/auth/portal/enter", undefined, {
    mode: "setup",
    username,
    password,
    code,
    displayName: "项目负责人",
    project: {
      name: "台球部落 · 隔离验收",
      goal: "约球体验与器材资料协作",
      repository: "https://example.test/team.git",
      baseRevision: "a".repeat(40),
    },
  });
  assert.ok(cookie);
  const owner = access.sessions[0];
  await request("/api/team/local-agents", owner.token, undefined, 404);
  await request(api + "/local-agents", owner.token, undefined, 404);
  const verifyDispatch = await dispatchWork(owner);
  const call = (path, body) => request(api + path, owner.token, body);
  const entry = await call("/knowledge", {
    title: "约球列表",
    source: "项目/约球列表.md",
    content: "切换城市时重置分页。\n切换城市保留已选日期。\n约球列表只显示当前城市的球房。",
  });
  assert.equal((await call(graph)).nodes.length, 0);
  await call("/knowledge/" + entry.id + "/approve", {
    version: 1,
    expectedLatestVersion: 1,
    expectedReviewCount: 0,
  });
  const nodes = (await call(graph)).nodes;
  assert.ok(nodes.length > 0);
  const message = await call("/messages", {
    requestId: randomUUID(),
    content: "约球列表切换城市后，请复核分页和已选日期。",
  });
  const task = await call("/tasks", {
    title: "复核约球列表的城市切换",
    instructions: "核对分页和筛选条件",
    acceptance: ["切换城市后回到第一页并保留已选日期"],
    assigneeId: owner.member.id,
    sourceMessageId: message.id,
  });
  const other = await request(api + "/create", key, {
    name: "其他项目",
    ownerName: "Other",
    goal: "Access check",
  });
  assert.equal((await request(api + graph, other.token)).nodes.length, 0);
  console.info("PASS knowledge approval, memory graph and project isolation");
  const chat = await openStream("/chat/events", owner.token);
  const execution = await openStream("/tasks/" + task.id + "/events/stream", owner.token);
  await stop();
  for (const reader of [chat, execution]) {
    while (!(await reader.read()).done) {
      // Drain any frames written immediately before shutdown.
    }
    reader.releaseLock();
  }
  console.info("PASS graceful shutdown with active chat and task streams");
  await start();
  const restored = await request(api + "/auth/portal/restore", undefined, {});
  const session = restored.sessions.find((s) => s.room.id === owner.room.id);
  assert.ok(session);
  await verifyDispatch(session);
  const room = await request(api + "/room", session.token);
  assert.ok(room.messages.some((m) => m.id === message.id));
  assert.ok(room.tasks.some((t) => t.id === task.id));
  const fresh = await request(api + graph, session.token);
  assert.deepEqual(fresh.nodes.map((n) => n.id).sort(), nodes.map((n) => n.id).sort());
  const recall = await request(api + "/memory/recall", session.token, {
    query: "约球列表切换城市",
    environment: "development",
  });
  assert.ok(recall.references.length > 0);
  console.info("PASS restart, portal session, group chat, task, memory and recall");
  await request(api + "/auth/portal/leave", undefined, {});
  assert.equal(cookie, undefined);
  await request(api + "/room", session.token, undefined, 401);
  console.info("PASS logout invalidates project access");
}

try {
  await writeFile(keyFile, key, { mode: 0o600 });
  await start();
  await verify();
} finally {
  await stop();
  await rm(root, { recursive: true, force: true });
}
