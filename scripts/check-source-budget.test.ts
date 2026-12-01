import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { findRegressions, inspectChangedSource, inspectSource } from "./check-source-budget";

test("counts code lines without counting comment-only lines", () => {
  const result = inspectSource(
    "apps/example/src/sample.ts",
    [
      "/** API summary. */",
      "export function sample(): string {",
      "  // Explain the result.",
      "",
      "  /* A longer comment",
      "     on a second line. */",
      '  const value = "ok"; // Keep this line.',
      "  return value;",
      "}",
    ].join("\n"),
  );
  assert.equal(result.codeLines, 4);
  assert.equal(result.explicitAny, 0);
  assert.equal(result.lineBudget, 300);
});

test("counts nonblank JSX and template literal lines without treating their text as comments", () => {
  const result = inspectSource(
    "apps/example/src/sample.tsx",
    [
      "export const label = (",
      "  <div>",
      "    // visible text",
      "",
      "    {`first",
      "",
      "/* second */`}",
      "  </div>",
      ");",
    ].join("\r\n"),
  );
  assert.equal(result.codeLines, 7);
});

test("reports explicit any and applies test budgets", () => {
  const result = inspectSource(
    "apps/example/test/sample.test.ts",
    ["type Value = any;", 'test("sample", () => undefined);'].join("\n"),
  );
  assert.equal(result.explicitAny, 1);
  assert.equal(result.lineBudget, 800);
});

test("only treats growth over an existing budget as a changed-source regression", () => {
  const current = inspectSource(
    "apps/example/src/legacy.ts",
    Array.from({ length: 301 }, (_, index) => `export const value${index} = ${index};`).join("\n"),
  );
  const baseline = { ...current, codeLines: 350 };
  assert.deepEqual(findRegressions([current], new Map([[current.file, baseline]])), []);
  assert.equal(
    findRegressions([current], new Map([[current.file, { ...current, codeLines: 300 }]])).length,
    1,
  );
  assert.equal(findRegressions([current], new Map()).length, 1);
});

test("compares committed changes against the chosen base and keeps rename history", (context) => {
  const repository = mkdtempSync(join(tmpdir(), "agentdesk-source-budget-"));
  context.after(() => rmSync(repository, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.com",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: repository, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ).trim();
  git("init");
  const legacy = "apps/example/legacy.ts";
  const renamed = "apps/example/历史 文件.ts";
  const added = "apps/example/added.ts";
  mkdirSync(join(repository, "apps/example"), { recursive: true });
  const source = Array.from(
    { length: 310 },
    (_, index) => `export const value${index} = ${index};`,
  );
  writeFileSync(join(repository, legacy), `${source.join("\n")}\n`);
  git("add", "--", legacy);
  git("commit", "-m", "Record baseline");
  const base = git("rev-parse", "HEAD");

  git("mv", "--", legacy, renamed);
  git("commit", "-m", "Move existing source");
  assert.deepEqual(inspectChangedSource(repository, base).regressions, []);

  appendFileSync(join(repository, renamed), "export const extra = 1;\n");
  writeFileSync(join(repository, added), "export type Incoming = any;\n");
  const report = inspectChangedSource(repository, base);
  assert.deepEqual(
    report.regressions.map(({ file, reason, baseline }) => [file, reason, baseline?.codeLines]),
    [
      [renamed, "line-budget-regression", 310],
      [added, "explicit-any", undefined],
    ],
  );
});
