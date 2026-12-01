import { strict as assert } from "node:assert";
import test from "node:test";
import { findRegressions, inspectSource } from "./check-source-budget";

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
