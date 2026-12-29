import { expect, it } from "vite-plus/test";
import { recallTrend } from "./recall-trend";

function batch(passed: number, failed: number, errors = 0) {
  return {
    runId: crypto.randomUUID(),
    testedAt: new Date().toISOString(),
    total: passed + failed + errors,
    passed,
    failed,
    errors,
  };
}

it("compares complete visible suites oldest first without mutating history", () => {
  const latest = batch(4, 0);
  const history = [latest, batch(1, 0), batch(3, 0, 1), batch(2, 2), batch(0, 4)];
  expect(recallTrend(history, 4)).toEqual([0, 50, 100]);
  expect(history[0]).toBe(latest);
});

it("excludes incomplete counts, empty batches and runs predating newly visible cases", () => {
  const history = [batch(0, 0), batch(0, 0, 2), { ...batch(1, 0), total: 2 }, batch(2, 0)];
  expect(recallTrend(history, 2)).toEqual([100]);
  expect(recallTrend(history, 3)).toEqual([]);
  expect(recallTrend(history, 0)).toEqual([]);
});

it("counts a one-case run when it covers the whole visible suite", () => {
  expect(recallTrend([batch(1, 0), batch(0, 1), batch(0, 0, 1)], 1)).toEqual([0, 100]);
});
