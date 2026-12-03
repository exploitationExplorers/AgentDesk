import assert from "node:assert/strict";
import test from "node:test";
import type { RunEventRecord } from "@agentdesk/shared";
import { formatTimelineLine } from "../src/task-output.js";

test("task timeline follows the terminal language and keeps upstream diagnostics verbatim", (t) => {
  const originalLocale = process.env.LC_ALL;
  t.after(() => {
    if (originalLocale === undefined) delete process.env.LC_ALL;
    else process.env.LC_ALL = originalLocale;
  });

  const record: RunEventRecord = {
    seq: 1,
    taskId: "task-1",
    runId: "run-1",
    parentRunId: "root-run",
    createdAt: "2026-12-03T00:00:00Z",
    event: {
      type: "run_ended",
      runId: "run-1",
      status: "failed",
      error: "上游服务不可用: $t(runEnded) {{status}} $&",
    },
  };

  process.env.LC_ALL = "en_US.UTF-8";
  assert.equal(
    formatTimelineLine(record),
    "  ↳[run-1] Run ended failed (上游服务不可用: $t(runEnded) {{status}} $&)",
  );
  process.env.LC_ALL = "zh_CN.UTF-8";
  assert.equal(
    formatTimelineLine(record),
    "  ↳[run-1] 运行结束 failed（上游服务不可用: $t(runEnded) {{status}} $&）",
  );
});
