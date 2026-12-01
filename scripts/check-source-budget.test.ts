import { strict as assert } from "node:assert";
import test from "node:test";
import { inspectSource } from "./check-source-budget";

test("counts code lines without counting comment-only lines", () => {
  const result = inspectSource(
    "apps/example/src/sample.ts",
    ["// comment", "", "export function sample(): string {", '  return "ok";', "}"].join("\n"),
  );
  assert.equal(result.codeLines, 3);
  assert.equal(result.explicitAny, 0);
  assert.equal(result.lineBudget, 300);
});

test("reports explicit any and applies test budgets", () => {
  const result = inspectSource(
    "apps/example/test/sample.test.ts",
    ["type Value = any;", 'test("sample", () => undefined);'].join("\n"),
  );
  assert.equal(result.explicitAny, 1);
  assert.equal(result.lineBudget, 800);
});
