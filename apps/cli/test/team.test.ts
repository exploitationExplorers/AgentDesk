import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { executeTeamTask, LocalTeamRunner, runTeamProcess } from "../src/team/runner.js";
import { parseCommand } from "../src/args.js";
import { saveTeamConnection, teamOrigin, teamRequest } from "../src/team/client.js";
import { teamCommand } from "../src/team/commands.js";
import { TeamImageRestoreInput, TeamOperationInput, type TeamClaim } from "@agentdesk/shared";
import { cliTranslation } from "../src/i18n/i18n.js";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true }).trim();
const teamText = cliTranslation("team-command");
test("team 命令解析与服务器地址不允许凭据或非 TLS 公网", () => {
  assert.equal(
    parseCommand(["team", "work", "--repo", "repo", "--runner-config", "config.json", "--once"])
      .command,
    "team",
  );
  assert.equal(parseCommand(["team", "say", "共同核对接口"]).positionals[1], "共同核对接口");
  assert.equal(parseCommand(["team", "propose-goal", "发布测试版"]).positionals[1], "发布测试版");
  assert.throws(() => parseCommand(["team", "propose-goal"]));
  assert.throws(() => parseCommand(["team", "erase"]));
  assert.throws(() => teamOrigin("http://example.com"));
  assert.throws(() => teamOrigin("https://user:password@example.com"));
  assert.equal(teamOrigin("http://127.0.0.1:17895"), "http://127.0.0.1:17895");
});

test("team work --once claims only the configured repository and restores signal handlers", async (context) => {
  const home = mkdtempSync(join(tmpdir(), "agentdesk-team-once-"));
  context.after(() => rmSync(home, { recursive: true, force: true }));
  const repo = join(home, "repo");
  const repository = "https://example.com/team/project";
  mkdirSync(repo);
  git(repo, "init", "--quiet");
  git(repo, "remote", "add", "origin", "git@example.com:team/project");
  const config = join(home, "runner.json");
  writeFileSync(
    config,
    JSON.stringify({ executor: "custom", checks: [{ name: "Test", command: "node", args: [] }] }),
  );
  const server = "https://example.com";
  const token = "t".repeat(32);
  saveTeamConnection(home, { server, token, roomId: "room", memberId: "operator" });
  const online = context.mock.method(console, "info", () => {});
  const fetch = context.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      assert.equal(url, `${server}/team-api/v1/claim`);
      assert.equal(options.method, "POST");
      assert.equal(new Headers(options.headers).get("Authorization"), `Bearer ${token}`);
      assert.deepEqual(JSON.parse(String(options.body)), {
        repository,
        capabilities: {
          runnerVersion: "0.1.4",
          protocolVersion: 1,
          executorKind: "custom",
          tools: ["Test"],
          shareExecution: false,
        },
      });
      return Response.json(null);
    },
  );
  const { positionals, values } = parseCommand([
    "team",
    "work",
    "--repo",
    repo,
    "--runner-config",
    config,
    "--once",
  ]);
  const interrupts = process.listenerCount("SIGINT");
  const terminations = process.listenerCount("SIGTERM");

  await teamCommand(home, positionals[0]!, positionals.slice(1), values);

  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(online.mock.callCount(), 1);
  assert.equal(process.listenerCount("SIGINT"), interrupts);
  assert.equal(process.listenerCount("SIGTERM"), terminations);
});

test("paired agent can propose from chat with or without a handoff and retry it", async (context) => {
  const home = mkdtempSync(join(tmpdir(), "agentdesk-team-image-"));
  context.after(() => rmSync(home, { recursive: true, force: true }));
  const server = "https://example.com";
  const token = "t".repeat(32);
  saveTeamConnection(home, { server, token, roomId: "catalog-room", memberId: "operator" });
  const requestId = randomUUID();
  const taskId = randomUUID();
  const sourceMessageId = randomUUID();
  const targetId = "test-item";
  const imageUrl = "https://images.example.com/example.webp";
  const expected = {
    requestId,
    tool: "record.image.update",
    sourceTaskId: taskId,
    sourceMessageId,
    targetId,
    value: imageUrl,
  };
  const requests: TeamOperationInput[] = [];
  const operation = {
    id: requestId,
    tool: expected.tool,
    sourceMessageId,
    requester: { memberId: "operator", kind: "agent", at: "2026-12-02T01:00:00Z" },
    status: "pending",
    preview: { targetId, before: { value: "", revision: "v1" }, after: imageUrl },
  };
  const outputs: unknown[] = [];
  context.mock.method(console, "info", (json: string) => outputs.push(JSON.parse(json)));
  context.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(new Headers(options.headers).get("Authorization"), `Bearer ${token}`);
    if (options.method === "GET") {
      assert.equal(url, `${server}/team-api/v1/operations?sourceMessageId=${sourceMessageId}`);
      return Response.json({
        items: [operation, { ...operation, id: randomUUID(), sourceMessageId: randomUUID() }],
      });
    }
    assert.equal(url, `${server}/team-api/v1/operations`);
    assert.equal(options.method, "POST");
    assert.ok(typeof options.body === "string");
    const body: unknown = JSON.parse(options.body);
    const input = TeamOperationInput.parse(body);
    requests.push(input);
    return Response.json({ ...operation, id: input.requestId });
  });
  const { positionals, values } = parseCommand([
    "team",
    "propose-image",
    taskId,
    targetId,
    imageUrl,
    "--request-id",
    requestId,
    "--source-message-id",
    sourceMessageId,
  ]);
  for (let attempt = 0; attempt < 2; attempt++)
    await teamCommand(home, "propose-image", positionals.slice(1), values);
  await assert.rejects(() =>
    teamCommand(home, "propose-image", [taskId, targetId, "http://example.com/img"], values),
  );
  assert.throws(() => parseCommand(["team", "propose-image", targetId, imageUrl]));
  assert.throws(() => parseCommand(["team", "operations", "--request-id", requestId]));
  assert.throws(() =>
    parseCommand(["team", "find-image", "sample", "--source-message-id", sourceMessageId]),
  );
  const chatRequestId = randomUUID();
  const chat = parseCommand([
    "team",
    "propose-image",
    targetId,
    imageUrl,
    "--source-message-id",
    sourceMessageId,
    "--request-id",
    chatRequestId,
  ]);
  await teamCommand(home, "propose-image", chat.positionals.slice(1), chat.values);
  const operations = parseCommand(["team", "operations", "--source-message-id", sourceMessageId]);
  await teamCommand(home, "operations", [], operations.values);
  const { sourceTaskId: _handoff, ...chatProposal } = expected;
  assert.deepEqual(requests, [expected, expected, { ...chatProposal, requestId: chatRequestId }]);
  assert.deepEqual(outputs, [
    operation,
    operation,
    { ...operation, id: chatRequestId },
    { items: [operation] },
  ]);
});

test("paired agent can look up candidates and request recovery with a stable ID", async (context) => {
  const home = mkdtempSync(join(tmpdir(), "agentdesk-team-restore-"));
  context.after(() => rmSync(home, { recursive: true, force: true }));
  const server = "https://example.com";
  const token = "t".repeat(32);
  saveTeamConnection(home, { server, token, roomId: "catalog-room", memberId: "operator" });
  const originalId = randomUUID();
  const requestId = randomUUID();
  const candidates = {
    items: [
      { id: "sample-a", name: "Example & Item" },
      { id: "sample-b", name: "Example & Item" },
    ],
  };
  const preview = {
    id: requestId,
    tool: "record.image.update",
    requester: { memberId: "operator", kind: "agent", at: "2026-12-02T01:00:00Z" },
    status: "pending",
    preview: {
      targetId: "sample-b",
      before: { value: "https://example.com/image.webp", revision: "v2" },
      after: "",
      restoresOperationId: originalId,
    },
  };
  const outputs: unknown[] = [];
  context.mock.method(console, "info", (json: string) => outputs.push(JSON.parse(json)));
  const fetcher = context.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      assert.equal(new Headers(options.headers).get("Authorization"), `Bearer ${token}`);
      const parsed = new URL(url);
      assert.equal(parsed.origin, server);
      if (options.method === "GET") {
        assert.equal(parsed.pathname, "/team-api/v1/operations/image-records");
        assert.equal(parsed.searchParams.get("name"), "Example & Item");
        return Response.json(candidates);
      }
      assert.equal(options.method, "POST");
      assert.equal(parsed.pathname, `/team-api/v1/operations/${originalId}/restore`);
      assert.ok(typeof options.body === "string");
      assert.deepEqual(TeamImageRestoreInput.parse(JSON.parse(options.body)), { requestId });
      return Response.json(preview, { status: 201 });
    },
  );
  const run = async (...argv: string[]) => {
    const {
      positionals: [action, ...words],
      values,
    } = parseCommand(["team", ...argv]);
    assert.ok(action);
    await teamCommand(home, action, words, values);
  };
  await run("find-image", " Example & Item ");
  await run("propose-image-restore", originalId, "--request-id", requestId);
  await run("propose-image-restore", originalId, "--request-id", requestId);
  await assert.rejects(() => run("propose-image-restore", "../operations"));
  await assert.rejects(() => run("find-image", "  "));
  assert.equal(fetcher.mock.callCount(), 3);
  assert.deepEqual(outputs, [candidates, preview, preview]);
});

test("真实 Git worktree、个人 Agent 进程、检查、推送与多分支集成", async () => {
  const directory = mkdtempSync(join(tmpdir(), "agentdesk-team-"));
  const bare = join(directory, "remote.git"),
    repo = join(directory, "repo");
  mkdirSync(repo);
  git(directory, "init", "--bare", bare);
  git(repo, "init");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "user.name", "test");
  writeFileSync(join(repo, "README.md"), "initial\n");
  git(repo, "add", ".");
  git(repo, "commit", "-m", "initial");
  const base = git(repo, "rev-parse", "HEAD");
  const repository = "https://example.com/team/im.git";
  git(repo, "remote", "add", "origin", repository);
  git(repo, "config", `url.${bare.replaceAll("\\", "/")}.insteadOf`, repository);
  git(repo, "push", "origin", "HEAD:main");
  const script = join(directory, "agent.cjs");
  writeFileSync(
    script,
    `const fs=require('node:fs');const cp=require('node:child_process');
const feature=process.argv[2]; fs.writeFileSync(feature+'.txt', 'implemented');
if(feature==='secret-history') fs.writeFileSync(feature+'.txt', 'sk-'+ 'x'.repeat(32));
cp.execFileSync('git',['add',feature+'.txt']); cp.execFileSync('git',['commit','-m','feat: '+feature]);
if(feature==='secret-history') {
  fs.writeFileSync(feature+'.txt', 'removed');
  cp.execFileSync('git',['add',feature+'.txt']); cp.execFileSync('git',['commit','-m','fix: remove secret']);
}`,
  );
  const claim = (title: string): TeamClaim => {
    const id = randomUUID();
    return {
      lease: "test",
      room: {
        id: "room",
        name: "IM",
        goal: "IM开发",
        repository,
        baseRevision: base,
        ownerId: "owner",
        createdAt: new Date().toISOString(),
      },
      dependencies: [],
      task: {
        id,
        roomId: "room",
        title,
        instructions: "实现功能",
        acceptance: ["检查通过"],
        assigneeId: "member",
        kind: "develop",
        dependsOn: [],
        branch: `agentdesk/${id}-1`,
        baseRevision: base,
        attempt: 1,
        status: "running",
        progress: "",
        createdAt: "",
        updatedAt: "",
      },
    };
  };
  try {
    const a = claim("accounts"),
      b = claim("messages");
    async function run(
      input: TeamClaim,
      feature: string,
      checkout = repo,
      options: {
        confirm?: (message: string) => Promise<boolean>;
        checkScript?: string;
      } = {},
    ) {
      const config = LocalTeamRunner.parse({
        executor: "custom",
        command: process.execPath,
        args: [script, feature],
        checks: [
          {
            name: "检查交付",
            command: process.execPath,
            args: [
              "-e",
              options.checkScript ??
                "if(require('node:child_process').execFileSync('git',['status','--porcelain']).length)process.exit(1)",
            ],
          },
        ],
      });
      return executeTeamTask({
        claim: input,
        repo: checkout,
        config,
        signal: new AbortController().signal,
        confirm: options.confirm ?? (async () => true),
        summarize: async () => "已完成并检查",
        progress: () => undefined,
      });
    }
    const first = await run(a, "accounts");
    const second = await run(b, "messages");
    assert.notEqual(first.revision, base);
    assert.notEqual(second.revision, base);
    assert.equal(git(repo, "status", "--porcelain"), "");
    assert.equal(git(repo, "rev-parse", "HEAD"), base);
    const integration = claim("IM 集成回归");
    integration.task.kind = "integrate";
    integration.task.dependsOn = [a.task.id, b.task.id];
    integration.dependencies = [
      { ...a.task, status: "approved", delivery: first },
      { ...b.task, status: "approved", delivery: second },
    ];
    const aggregate = await run(integration, "unused");
    const tree = git(repo, "ls-tree", "--name-only", aggregate.revision);
    assert.match(tree, /accounts.txt/);
    assert.match(tree, /messages.txt/);
    assert.equal(
      git(directory, "--git-dir", bare, "rev-parse", integration.task.branch),
      aggregate.revision,
    );
    assert.equal(readFileSync(join(repo, "README.md"), "utf8"), "initial\n");
    const secondRepo = join(directory, "web");
    const secondBare = join(directory, "web.git");
    const secondSshOrigin = "git@example.com:team/web.git";
    const secondOrigin = "https://example.com/team/web.git";
    git(directory, "init", "--bare", secondBare);
    git(directory, "init", secondRepo);
    git(secondRepo, "config", "user.email", "test@example.com");
    git(secondRepo, "config", "user.name", "test");
    git(secondRepo, "commit", "--allow-empty", "-m", "web baseline");
    const webBase = git(secondRepo, "rev-parse", "HEAD");
    git(secondRepo, "remote", "add", "origin", secondSshOrigin);
    git(secondRepo, "config", `url.${secondBare.replaceAll("\\", "/")}.insteadOf`, secondSshOrigin);
    git(secondRepo, "push", "origin", "HEAD:main");
    const web = claim("Web 客户端");
    web.room.additionalRepositories = [
      { id: "web", name: "Web", repository: secondOrigin, baseRevision: webBase },
    ];
    web.task.repositoryId = "web";
    web.task.baseRevision = webBase;
    web.task.dependsOn = [a.task.id];
    web.dependencies = [{ ...a.task, status: "approved", delivery: first }];
    await assert.rejects(
      run(web, "web"),
      (error: Error) => error.message === teamText.catalog.repositoryMismatch,
    );
    await assert.rejects(
      run({ ...web, task: { ...web.task, kind: "integrate" } }, "web", secondRepo),
      (error: Error) => error.message === teamText.catalog.crossRepositoryIntegration,
    );
    const webDelivery = await run(web, "web", secondRepo);
    assert.equal(git(secondRepo, "rev-parse", `${webDelivery.revision}^`), webBase);
    assert.equal(git(secondRepo, "ls-tree", "--name-only", webDelivery.revision), "web.txt");
    assert.equal(
      git(directory, "--git-dir", secondBare, "rev-parse", web.task.branch),
      webDelivery.revision,
    );
    assert.equal(git(directory, "--git-dir", bare, "branch", "--list", web.task.branch), "");

    const changedDuringCheck = claim("检查期间产生新提交");
    await assert.rejects(
      run(changedDuringCheck, "changed-during-check", repo, {
        checkScript: `require('node:child_process').execFileSync('git', ['commit', '--allow-empty', '-m', 'unexpected commit'])`,
      }),
      (error: Error) => error.message === teamText.catalog.commitChangedDuringCheck,
    );
    assert.equal(
      git(directory, "--git-dir", bare, "branch", "--list", changedDuringCheck.task.branch),
      "",
    );

    const changedDuringConfirmation = claim("确认期间产生新提交");
    const deliveryWorktree = join(
      directory,
      ".repo-team-worktrees",
      `${changedDuringConfirmation.task.id}-${changedDuringConfirmation.task.attempt}`,
    );
    const delivery = await run(changedDuringConfirmation, "reviewed", repo, {
      confirm: async (message) => {
        const confirmationPrefix = teamText
          .translate("pushConfirmation", { branch: "TEAM_BRANCH" })
          .split("TEAM_BRANCH")[0]!;
        if (!message.startsWith(confirmationPrefix)) return true;
        const reviewedRevision = git(deliveryWorktree, "rev-parse", "HEAD");
        assert.ok(message.includes(reviewedRevision));
        assert.ok(message.includes("reviewed.txt"));
        writeFileSync(join(deliveryWorktree, "unreviewed.txt"), "unreviewed");
        git(deliveryWorktree, "add", "unreviewed.txt");
        git(deliveryWorktree, "commit", "-m", "add unreviewed change");
        return true;
      },
    });
    assert.equal(git(deliveryWorktree, "rev-parse", "HEAD^"), delivery.revision);
    assert.equal(
      git(directory, "--git-dir", bare, "rev-parse", changedDuringConfirmation.task.branch),
      delivery.revision,
    );

    const declinedDelivery = claim("拒绝交付");
    await assert.rejects(
      run(declinedDelivery, "declined-delivery", repo, {
        confirm: async (message) =>
          !message.startsWith(
            teamText
              .translate("pushConfirmation", { branch: "TEAM_BRANCH" })
              .split("TEAM_BRANCH")[0]!,
          ),
      }),
      (error: Error) => error.message === teamText.catalog.deliveryDenied,
    );
    assert.equal(
      git(directory, "--git-dir", bare, "branch", "--list", declinedDelivery.task.branch),
      "",
    );

    const secretHistory = claim("历史中的秘密也不能推送");
    await assert.rejects(
      run(secretHistory, "secret-history"),
      (error: Error) => error.message === teamText.catalog.secretContentBlocked,
    );
    assert.throws(() =>
      git(directory, "--git-dir", bare, "rev-parse", "--verify", secretHistory.task.branch),
    );
    const declined = claim("拒绝执行");
    await assert.rejects(
      executeTeamTask({
        claim: declined,
        repo,
        config: LocalTeamRunner.parse({
          executor: "custom",
          command: process.execPath,
          checks: [{ name: "test", command: process.execPath, args: ["-e", ""] }],
        }),
        signal: new AbortController().signal,
        confirm: async () => false,
        readKnowledge: async () => assert.fail("Knowledge was fetched before local approval"),
        summarize: async () => "",
        progress: () => undefined,
      }),
      /未批准/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
test("HTTP 重定向不能带走团队 bearer 凭证", async () => {
  const { createServer } = await import("node:http");
  const server = createServer((_req, res) => {
    res.writeHead(307, { Location: "https://example.com/leak" });
    res.end();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    await assert.rejects(
      teamRequest(`http://127.0.0.1:${address.port}`, "never-forward-this", "/room"),
    );
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
});

test("连接撤权的 AbortSignal 停止实际本机进程", async () => {
  const directory = mkdtempSync(join(tmpdir(), "agentdesk-team-stop-"));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 200);
  try {
    const code = await runTeamProcess(
      process.execPath,
      ["-e", "setInterval(()=>{},1000)"],
      directory,
      controller.signal,
    );
    assert.equal(code, 1);
  } finally {
    clearTimeout(timer);
    rmSync(directory, { recursive: true, force: true });
  }
});
