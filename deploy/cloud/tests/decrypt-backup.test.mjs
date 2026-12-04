import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const encrypt = fileURLToPath(new URL("../encrypt-backup.mjs", import.meta.url));
const decrypt = fileURLToPath(new URL("../decrypt-backup.mjs", import.meta.url));

function restoreFixture(context) {
  const directory = mkdtempSync(join(tmpdir(), "agentdesk-decrypt-test-"));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const privateKeyFile = join(directory, "private.pem");
  const publicKeyFile = join(directory, "public.pem");
  writeFileSync(privateKeyFile, privateKey, { mode: 0o600 });
  writeFileSync(publicKeyFile, publicKey);
  return {
    directory,
    async backup(name, content) {
      const source = join(directory, name);
      writeFileSync(source, content);
      await run(process.execPath, [encrypt, source, publicKeyFile]);
      return `${source}.enc`;
    },
    restore(file, output) {
      return run(process.execPath, [decrypt, file, privateKeyFile, output]);
    },
  };
}

test("restore preserves a pre-existing partial file and cleans up after authentication failure", async (context) => {
  const { directory, backup, restore } = restoreFixture(context);
  const contents = "verified backup contents";
  const encrypted = await backup("database", contents);
  const output = join(directory, "restored");
  const existingPartial = `${output}.partial`;
  writeFileSync(existingPartial, "belongs to an earlier restore");

  await restore(encrypted, output);
  assert.equal(readFileSync(output, "utf8"), contents);
  if (process.platform !== "win32") assert.equal(statSync(output).mode & 0o777, 0o600);
  await assert.rejects(restore(encrypted, output));
  assert.equal(readFileSync(output, "utf8"), contents);
  assert.equal(readFileSync(existingPartial, "utf8"), "belongs to an earlier restore");

  const corrupt = readFileSync(encrypted);
  corrupt[0] ^= 1;
  writeFileSync(encrypted, corrupt);
  const failedOutput = join(directory, "failed");
  await assert.rejects(restore(encrypted, failedOutput));
  assert.equal(existsSync(failedOutput), false);
  assert.equal(
    readdirSync(directory).some((name) => name.startsWith(".agentdesk-restore-")),
    false,
  );
});

test("concurrent restores to one output can publish only once", async (context) => {
  const { directory, backup, restore } = restoreFixture(context);
  const first = Buffer.alloc(4 * 1024 * 1024, "a");
  const second = Buffer.alloc(4 * 1024 * 1024, "b");
  const [firstBackup, secondBackup] = await Promise.all([
    backup("first", first),
    backup("second", second),
  ]);
  const output = join(directory, "restored");
  const results = await Promise.allSettled([
    restore(firstBackup, output),
    restore(secondBackup, output),
  ]);

  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.deepEqual(readFileSync(output), results[0].status === "fulfilled" ? first : second);
  assert.equal(
    readdirSync(directory).some((name) => name.startsWith(".agentdesk-restore-")),
    false,
  );
});
