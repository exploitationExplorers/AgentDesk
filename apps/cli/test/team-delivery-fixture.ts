import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { TeamClaim } from "@agentdesk/shared";
import { z } from "zod";
import { executeTeamTask, LocalTeamRunner } from "../src/team/runner.js";

const { repo, name, summary, claim } = z
  .strictObject({
    repo: z.string(),
    name: z.enum(["api", "web"]),
    summary: z.string(),
    claim: TeamClaim,
  })
  .parse(JSON.parse(readFileSync(0, "utf8")));
// Automatic confirmations are limited to the disposable fixture and its local bare origin.
const root = dirname(realpathSync(repo));
assert.equal(dirname(root), realpathSync(tmpdir()));
assert.ok(basename(root).startsWith("agentdesk-delivery-"));
assert.equal(realpathSync(repo), join(root, name));
for (const flags of [[], ["--push"]]) {
  const origin = execFileSync("git", ["remote", "get-url", ...flags, "--all", "origin"], {
    cwd: repo,
    encoding: "utf8",
  }).trim();
  assert.equal(realpathSync(origin), join(root, `${name}.git`));
}
const check = `${name}-contract`;
const filename = `${name}.cjs`;
const contents =
  name === "api"
    ? 'module.exports = { postalCode: "00123" };'
    : "module.exports = order => order.postalCode;";
const checkScript =
  name === "api"
    ? `require('node:assert/strict').equal(require('./api.cjs').postalCode, '00123')`
    : `if (require('./web.cjs')({ postalCode: '00123' }) !== '00123') process.exit(1)`;
const repairHint = "Preserve leading zeroes in postal codes";
const script = `
    const assert = require('node:assert/strict');
    const git = (...args) => require('node:child_process').execFileSync('git', args);
    if ('${name}' === 'web') assert.ok(process.argv[1].includes('contract:v2:postalCode'));
    const repair = process.argv[1].includes('${repairHint}');
    const implementation = '${name}' === 'web' && !repair ? 'module.exports = order => Number(order.postalCode);' : ${JSON.stringify(contents)};
    require('node:fs').writeFileSync('${filename}', implementation);
    git('add', '${filename}');
    git('commit', '-m', repair ? 'fix(web): preserve leading zeroes' : 'feat(${name}): support postal codes');`;
const approvals: string[] = [];
const stages: string[] = [];
const delivery = await executeTeamTask({
  claim,
  repo,
  config: LocalTeamRunner.parse({
    executor: "custom",
    command: process.execPath,
    args: ["-e", script],
    checks: [{ name: check, repairHint, command: process.execPath, args: ["-e", checkScript] }],
  }),
  signal: AbortSignal.timeout(30_000),
  confirm: async (prompt) => {
    approvals.push(prompt);
    return true;
  },
  renewLease: async () => undefined,
  progress: (text) => stages.push(text),
  summarize: async () => summary,
});
assert.equal(approvals.length, 2);
assert.ok(approvals[1]?.includes(delivery.revision));
process.stdout.write(JSON.stringify({ delivery, stages }));
