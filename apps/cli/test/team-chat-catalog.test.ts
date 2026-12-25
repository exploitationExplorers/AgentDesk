import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { promisify } from "node:util";
import { teamAgentCatalog } from "@agentdesk/shared";

test("the standalone setup catalog works before pairing and never claims a client is online", async () => {
  const args = process.env.AGENTDESK_TEST_TEAM_CLIENT
    ? [process.env.AGENTDESK_TEST_TEAM_CLIENT]
    : ["--import", "tsx", "src/team/standalone.ts"];
  const { stdout } = await promisify(execFile)(process.execPath, [...args, "chat-catalog"]);
  assert.deepEqual(JSON.parse(stdout), teamAgentCatalog);
  assert.doesNotMatch(stdout, /token|available|online|command/i);
});
