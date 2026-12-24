import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { readReviewPatch } from "../src/team/review-checkout.js";
import { reviewTeamDiff } from "../src/team/review-diff.js";

function checkout(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "agentdesk-diff-"));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: directory,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const repository = "https://example.test/demo/service.git";
  git("init");
  git("config", "user.email", "reviewer@example.test");
  git("config", "user.name", "Reviewer");
  git("config", "commit.gpgsign", "false");
  git("remote", "add", "origin", repository);
  const commit = (name: string, content: string | Buffer) => {
    writeFileSync(join(directory, name), content);
    git("add", "-f", "--", name);
    git("commit", "-m", "test: change input");
    return git("rev-parse", "HEAD");
  };
  const baseRevision = commit("input.ts", "export const code = 123;\n");
  const revision = commit("input.ts", 'export const code = "00123";\n');
  const context = {
    roomId: randomUUID(),
    memberId: randomUUID(),
    connectionId: randomUUID(),
    taskId: randomUUID(),
    attempt: 1,
    messageId: randomUUID(),
    content: "Check leading zeros",
    repository,
    baseRevision,
    revision,
  };
  const connection = { ...context, server: "http://localhost", token: "test-connection-private" };
  const read = (changes: Partial<typeof context> = {}) =>
    readReviewPatch(
      directory,
      { ...context, ...changes },
      connection.token,
      new AbortController().signal,
    );
  return { directory, git, context, connection, read, commit };
}

test("only reads the pinned commits, with no external diff or working tree data", async (t) => {
  const { read, git, context, directory } = checkout(t);
  git("config", "diff.external", "not-an-executable");
  writeFileSync(join(directory, "input.ts"), "private uncommitted text");
  const { patch, files } = await read();
  assert.equal(files, 1);
  assert.match(patch, /00123/);
  assert.doesNotMatch(patch, /uncommitted/);
  assert.equal(readFileSync(join(directory, "input.ts"), "utf8"), "private uncommitted text");
  await assert.rejects(read({ repository: "https://example.test/different.git" }));
  await assert.rejects(read({ revision: context.baseRevision }));
  await assert.rejects(read({ revision: context.baseRevision, baseRevision: context.revision }));
  await assert.rejects(read({ revision: "b".repeat(40) }));
});

test("never truncates or shares credentials, binary or oversized diffs", async (t) => {
  const { read, commit, connection } = checkout(t);
  const cases: Array<[string, string | Buffer]> = [
    ["values.bin", Buffer.from([0, 1, 2])],
    [".env.local", "example"],
    ["settings.ts", 'const password = "example"'],
    ["token.txt", connection.token],
    ["too-long.txt", "a\n".repeat(40000)],
    ["controls.txt", "\u001b[31mreview"],
  ];
  for (const [name, content] of cases) {
    const baseRevision = commit("base.txt", name);
    const revision = commit(name, content);
    await assert.rejects(read({ baseRevision, revision }));
  }
});

test("declining the local preview never claims a request or launches a provider", async (t) => {
  const { context, connection, directory } = checkout(t);
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    requests.push(url);
    assert.equal(JSON.parse(String(options.body)).start, undefined);
    return Response.json(context);
  });
  let shown = "";
  await assert.rejects(
    reviewTeamDiff(connection, context.messageId, "codex-local", directory, async (text) => {
      shown = text;
      return false;
    }),
  );
  assert.match(shown, /00123/);
  assert.deepEqual(requests, ["http://localhost/team-api/v1/chat/review-diff"]);
});
