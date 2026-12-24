import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { cliTranslation } from "../src/i18n/i18n.js";
import { verifyTeamDelivery } from "../src/team/delivery-checks.js";
import { LocalTeamRunner } from "../src/team/runner.js";

const { catalog, translate } = cliTranslation("team-command");
function setup(context: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "agentdesk-check-repair-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "local");
  execFileSync("git", ["init", "--quiet", cwd]);
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  git("config", "user.name", "Check Fixture");
  git("config", "user.email", "checks@example.test");
  git("config", "commit.gpgsign", "false");
  const commit = (value: string) => {
    writeFileSync(join(cwd, "value"), value);
    git("add", "value");
    git("commit", "-m", "fix: update value");
    return git("rev-parse", "HEAD");
  };
  const baseRevision = commit("original");
  const failed = commit("broken");
  const record = join(root, "checks");
  const check = (name: string, body: string) => ({
    name,
    command: process.execPath,
    args: [
      "-e",
      `const fs=require('node:fs');fs.appendFileSync(process.argv[1], '${name},');const value=fs.readFileSync('value','utf8');${body}`,
      record,
    ],
  });
  const config = LocalTeamRunner.parse({
    executor: "custom",
    checks: [
      check("syntax", "if(value==='regression')process.exit(2)"),
      { ...check("contract", "if(value!=='fixed')process.exit(7)"), repairHint: "Check the value" },
    ],
  });
  const controller = new AbortController();
  const stages: string[] = [];
  const options = {
    cwd,
    baseRevision,
    config,
    signal: controller.signal,
    progress: (stage: string) => {
      stages.push(stage);
    },
    renewLease: async () => undefined,
    repair: async () => assert.fail("Unexpected repair"),
  };
  return {
    options,
    failed,
    commit,
    git,
    controller,
    stages,
    history: () => readFileSync(record, "utf8"),
  };
}

test("a repair needs a current lease and a fresh pass of every check on the new commit", async (context) => {
  const { options, commit, git, failed, stages, history } = setup(context);
  const result = await verifyTeamDelivery({
    ...options,
    renewLease: async (stage) => {
      assert.equal(stage, catalog.repairProgress);
      stages.push("renewed");
    },
    repair: async (failure) => {
      assert.deepEqual(failure, { name: "contract", exitCode: 7, hint: "Check the value" });
      assert.deepEqual(stages, [catalog.checkProgress, "renewed", catalog.repairProgress]);
      commit("fixed");
    },
  });
  assert.equal(history(), "syntax,contract,syntax,contract,");
  assert.equal(git("rev-parse", `${result.revision}^`), failed);
  assert.deepEqual(result.checks, [
    { name: "syntax", exitCode: 0 },
    { name: "contract", exitCode: 0 },
  ]);
});
for (const value of ["regression", "still broken", "broken"]) {
  test(`repair stops without delivery or a second retry: ${value}`, async (context) => {
    const { options, commit } = setup(context);
    let calls = 0;
    const expected =
      value === "broken"
        ? catalog.repairUnchanged
        : translate("checkFailed", { name: value === "regression" ? "syntax" : "contract" });
    await assert.rejects(
      verifyTeamDelivery({
        ...options,
        repair: async () => {
          calls++;
          if (value !== "broken") commit(value);
        },
      }),
      { message: expected },
    );
    assert.equal(calls, 1);
  });
}
test("failed checks without an explicit local hint are terminal", async (context) => {
  const { options } = setup(context);
  delete options.config.checks[1]!.repairHint;
  await assert.rejects(verifyTeamDelivery(options), {
    message: translate("checkFailed", { name: "contract" }),
  });
});
test("a rejected lease cannot start a repair", async (context) => {
  const { options } = setup(context);
  await assert.rejects(
    verifyTeamDelivery({
      ...options,
      renewLease: async () => {
        throw new Error("LEASE_EXPIRED");
      },
    }),
    /LEASE_EXPIRED/,
  );
});
test("a stop during lease renewal cancels the repair", async (context) => {
  const { options, controller } = setup(context);
  await assert.rejects(
    verifyTeamDelivery({ ...options, renewLease: async () => controller.abort() }),
    { name: "AbortError" },
  );
});
test("a check that modifies tracked files cannot request a repair", async (context) => {
  const { options } = setup(context);
  options.config.checks[1]!.args = [
    "-e",
    `require('node:fs').writeFileSync('value','changed');process.exit(1)`,
  ];
  await assert.rejects(verifyTeamDelivery(options), { message: catalog.uncommittedDelivery });
});
test(
  "a terminated check cannot request a repair",
  { skip: process.platform === "win32" },
  async (context) => {
    const { options } = setup(context);
    options.config.checks[1]!.args = ["-e", `process.kill(process.pid,'SIGTERM')`];
    await assert.rejects(verifyTeamDelivery(options), { message: catalog.checkInterrupted });
  },
);
