import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { TeamDelivery, type TeamClaim } from "@agentdesk/shared";

// Run the production Git and check pipeline against two disposable local origins. Only the
// coding process is deterministic: the consumer must actually receive the producer's contract.
export function createDeliveryCheckout(directory: string, name: "api" | "web") {
  const repo = join(directory, name);
  const origin = join(directory, `${name}.git`).replaceAll("\\", "/");
  const repository = `https://example.test/store/${name}.git`;
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: directory,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "--bare", origin);
  git("init", repo);
  const local = (...args: string[]) => git("-C", repo, ...args);
  local("config", "user.name", "Fixture Developer");
  local("config", "user.email", "developer@example.test");
  local("config", "commit.gpgsign", "false");
  local("commit", "--allow-empty", "-m", `Initialize ${name}`);
  local("remote", "add", "origin", repository);
  local("config", `url.${origin}.insteadOf`, repository);
  assert.equal(local("remote", "get-url", "--push", "origin"), origin);
  local("push", "origin", "HEAD:main");
  const baseRevision = local("rev-parse", "HEAD");
  const check = `${name}-contract`;
  const filename = `${name}.cjs`;
  return {
    repository,
    baseRevision,
    check,
    execute(claim: TeamClaim, summary: string) {
      // Keep CLI localization and application globals in their own process. Never pass the lease to the fixture.
      const result = execFileSync(
        process.execPath,
        ["--import", "tsx", "test/team-delivery-fixture.ts"],
        {
          cwd: new URL("../../cli/", import.meta.url),
          input: JSON.stringify({ repo, name, summary, claim: { ...claim, lease: "fixture" } }),
          encoding: "utf8",
          timeout: 40_000,
        },
      );
      const output = JSON.parse(result.trim().split("\n").at(-1) ?? "");
      const delivery = TeamDelivery.parse(output.delivery);
      const stages: unknown = output.stages;
      assert.ok(Array.isArray(stages) && stages.every((text) => typeof text === "string"));
      if (name === "web" && claim.task.kind === "develop") {
        assert.equal(local("rev-parse", `${delivery.revision}^^`), baseRevision);
        assert.match(local("show", `${delivery.revision}^:web.cjs`), /Number/);
        assert.doesNotMatch(local("show", `${delivery.revision}:web.cjs`), /Number/);
      }
      assert.equal(git("--git-dir", origin, "rev-parse", claim.task.branch), delivery.revision);
      assert.equal(local("ls-tree", "--name-only", delivery.revision), filename);
      assert.equal(local("rev-parse", "HEAD"), baseRevision);
      assert.deepEqual(delivery.checks, [{ name: check, exitCode: 0 }]);
      if (claim.task.kind === "integrate") {
        assert.equal(
          local("rev-parse", `${delivery.revision}^2`),
          claim.dependencies[0]?.delivery?.revision,
        );
      }
      return { delivery, stages: stages.map(String) };
    },
  };
}
