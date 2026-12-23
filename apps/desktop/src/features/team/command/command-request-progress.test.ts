import type { TeamOperation, TeamSurfaceCheck, TeamTask } from "@agentdesk/shared";
import { describe, expect, it } from "vite-plus/test";
import { fetchSourceOperations, summarizeCommandRequestProgress } from "./command-request-progress";

const SOURCE_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_SOURCE_ID = "22222222-2222-4222-8222-222222222222";
const ROOM_ID = "33333333-3333-4333-8333-333333333333";
const MEMBER_ID = "44444444-4444-4444-8444-444444444444";
const BASE_REV = "a".repeat(40);
const EVIDENCE_SHA = "b".repeat(64);
const NOW_MS = Date.parse("2026-12-23T06:00:00.000Z");

function makeTask(overrides: Partial<TeamTask> = {}): TeamTask {
  return {
    id: "55555555-5555-4555-8555-555555555555",
    roomId: ROOM_ID,
    sourceMessageId: SOURCE_ID,
    title: "Implement feature",
    instructions: "Implement and test.",
    assigneeId: MEMBER_ID,
    kind: "develop",
    dependsOn: [],
    acceptance: ["Passes unit tests"],
    branch: "agentdesk/55555555-5555-4555-8555-555555555555-1",
    baseRevision: BASE_REV,
    status: "queued",
    attempt: 1,
    progress: "Queued",
    createdAt: "2026-12-23T05:00:00.000Z",
    updatedAt: "2026-12-23T05:00:00.000Z",
    ...overrides,
  };
}

function makeCheck(overrides: Partial<TeamSurfaceCheck> = {}): TeamSurfaceCheck {
  return {
    id: "66666666-6666-4666-8666-666666666666",
    memberId: MEMBER_ID,
    connectedAt: "2026-12-23T05:00:00.000Z",
    surface: "web",
    skill: {
      entryId: "skill-1",
      version: 1,
    },
    createdAt: "2026-12-23T05:50:00.000Z",
    expiresAt: "2026-12-23T06:10:00.000Z",
    ...overrides,
  };
}

const BASE_OP = {
  id: "77777777-7777-4777-8777-777777777777",
  tool: "project.goal.update" as const,
  sourceMessageId: SOURCE_ID,
  preview: {
    targetId: "goal",
    before: { value: "old", revision: "rev-1" },
    after: "new",
  },
  requester: { memberId: MEMBER_ID, at: "2026-12-23T05:00:00.000Z", kind: "human" as const },
};

const APPROVAL = { memberId: MEMBER_ID, at: "2026-12-23T05:10:00.000Z" };
const DECISION = { memberId: MEMBER_ID, at: "2026-12-23T05:12:00.000Z" };
const OBSERVED = { value: "new", revision: "rev-2" };

function makeCompletedOp(
  extra: {
    id?: string;
    sourceMessageId?: string;
    surfaceChecks?: TeamSurfaceCheck[];
    orderReadback?: {
      observedPosition: number;
      expectedPosition: number;
      observedValue: number;
      nonTargetFieldsPreserved: boolean;
    };
  } = {},
): TeamOperation {
  return {
    ...BASE_OP,
    id: extra.id ?? BASE_OP.id,
    sourceMessageId: "sourceMessageId" in extra ? extra.sourceMessageId : BASE_OP.sourceMessageId,
    status: "completed",
    approval: APPROVAL,
    execution: {
      memberId: MEMBER_ID,
      at: "2026-12-23T05:20:00.000Z",
      observed: OBSERVED,
      surfaceChecks: extra.surfaceChecks,
      orderReadback: extra.orderReadback,
    },
  };
}

describe("summarizeCommandRequestProgress", () => {
  it("returns standby with 0 progress when no source is selected and 1 when source has no linked work", () => {
    const empty = summarizeCommandRequestProgress({
      sourceId: undefined,
      tasks: [makeTask({ status: "approved" })],
      operations: [makeCompletedOp()],
      nowMs: NOW_MS,
    });
    expect(empty).toMatchObject({
      status: "standby",
      progress: 0,
      tone: "",
      completed: false,
      tasks: [],
      operations: [],
    });

    const unstarted = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [makeTask({ sourceMessageId: OTHER_SOURCE_ID, status: "approved" })],
      operations: [makeCompletedOp({ sourceMessageId: OTHER_SOURCE_ID })],
      nowMs: NOW_MS,
    });
    expect(unstarted).toMatchObject({
      status: "standby",
      progress: 1,
      tone: "",
      completed: false,
      tasks: [],
      operations: [],
      checks: [],
    });
  });

  it("allows pure development requests to complete only when all linked tasks are approved", () => {
    const queued = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [makeTask({ status: "queued" })],
      operations: [],
      nowMs: NOW_MS,
    });
    expect(queued).toMatchObject({
      status: "queued",
      progress: 2,
      tone: "amber",
      completed: false,
    });

    const waiting = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [makeTask({ status: "queued", executionRequestedAt: "2026-12-23T05:05:00.000Z" })],
      operations: [],
      nowMs: NOW_MS,
    });
    expect(waiting).toMatchObject({
      status: "waiting",
      progress: 3,
      tone: "amber",
      completed: false,
    });

    const partial = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [
        makeTask({ id: "t-1", kind: "develop", status: "approved" }),
        makeTask({ id: "t-2", kind: "integrate", status: "running", dependsOn: ["t-1"] }),
      ],
      operations: [],
      nowMs: NOW_MS,
    });
    expect(partial).toMatchObject({
      status: "running",
      progress: 3,
      tone: "amber",
      completed: false,
    });

    const review = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [
        makeTask({ id: "t-1", kind: "develop", status: "approved" }),
        makeTask({ id: "t-2", kind: "integrate", status: "submitted", dependsOn: ["t-1"] }),
      ],
      operations: [],
      nowMs: NOW_MS,
    });
    expect(review).toMatchObject({
      status: "pendingReview",
      progress: 4,
      tone: "amber",
      completed: false,
      pendingTaskReviews: 1,
    });

    const done = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [
        makeTask({ id: "t-1", kind: "develop", status: "approved" }),
        makeTask({ id: "t-2", kind: "integrate", status: "approved", dependsOn: ["t-1"] }),
      ],
      operations: [],
      nowMs: NOW_MS,
    });
    expect(done).toMatchObject({ status: "completed", progress: 5, tone: "", completed: true });
  });

  it("reports blocked and cancelled tasks honestly and never completes early", () => {
    const blocked = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [
        makeTask({ id: "t-1", status: "approved" }),
        makeTask({ id: "t-2", status: "blocked" }),
      ],
      operations: [],
      nowMs: NOW_MS,
    });
    expect(blocked).toMatchObject({
      status: "blocked",
      progress: 3,
      tone: "rose",
      completed: false,
      blocked: true,
    });

    const cancelled = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [
        makeTask({ id: "t-1", status: "approved" }),
        makeTask({ id: "t-2", status: "cancelled" }),
      ],
      operations: [],
      nowMs: NOW_MS,
    });
    expect(cancelled).toMatchObject({
      status: "cancelled",
      progress: 2,
      tone: "rose",
      completed: false,
    });

    const blockedOverRunning = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [
        makeTask({ id: "t-1", status: "running" }),
        makeTask({ id: "t-2", status: "blocked" }),
      ],
      operations: [],
      nowMs: NOW_MS,
    });
    expect(blockedOverRunning).toMatchObject({
      status: "blocked",
      progress: 3,
      tone: "rose",
      completed: false,
      blocked: true,
    });

    const runningOverSubmitted = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [
        makeTask({ id: "t-1", status: "submitted" }),
        makeTask({ id: "t-2", status: "running" }),
      ],
      operations: [],
      nowMs: NOW_MS,
    });
    expect(runningOverSubmitted).toMatchObject({
      status: "running",
      progress: 3,
      tone: "amber",
      completed: false,
      pendingTaskReviews: 1,
    });
  });

  it("verifies readback and active surface checks for operations and aggregates all operations", () => {
    const pendingOp: TeamOperation = { ...BASE_OP, id: "op-2", status: "pending" };
    const multiOp = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [],
      operations: [makeCompletedOp({ id: "op-1" }), pendingOp],
      nowMs: NOW_MS,
    });
    expect(multiOp).toMatchObject({
      status: "pendingReview",
      progress: 2,
      tone: "amber",
      completed: false,
      pendingApprovals: 1,
    });

    const waitingSurface = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [],
      operations: [makeCompletedOp({ surfaceChecks: [makeCheck()] })],
      nowMs: NOW_MS,
    });
    expect(waitingSurface).toMatchObject({
      status: "verifying",
      progress: 4,
      tone: "amber",
      completed: false,
    });

    const overdueSurface = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [],
      operations: [
        makeCompletedOp({
          surfaceChecks: [makeCheck({ expiresAt: "2026-12-23T05:59:59.000Z" })],
        }),
      ],
      nowMs: NOW_MS,
    });
    expect(overdueSurface).toMatchObject({
      status: "blocked",
      progress: 4,
      tone: "rose",
      completed: false,
      blocked: true,
    });

    const mismatchSurface = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [],
      operations: [
        makeCompletedOp({
          surfaceChecks: [
            makeCheck({
              result: {
                position: 3,
                evidenceSha256: EVIDENCE_SHA,
                observedAt: "2026-12-23T05:55:00.000Z",
                matches: false,
              },
            }),
          ],
        }),
      ],
      nowMs: NOW_MS,
    });
    expect(mismatchSurface).toMatchObject({
      status: "blocked",
      progress: 4,
      tone: "rose",
      completed: false,
    });

    const badReadback = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [],
      operations: [
        makeCompletedOp({
          orderReadback: {
            observedPosition: 4,
            expectedPosition: 2,
            observedValue: 20,
            nonTargetFieldsPreserved: true,
          },
        }),
      ],
      nowMs: NOW_MS,
    });
    expect(badReadback).toMatchObject({
      status: "blocked",
      progress: 4,
      tone: "rose",
      completed: false,
    });

    const verifiedOp = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [],
      operations: [
        makeCompletedOp({
          orderReadback: {
            observedPosition: 2,
            expectedPosition: 2,
            observedValue: 10,
            nonTargetFieldsPreserved: true,
          },
          surfaceChecks: [
            makeCheck({ id: "c-1", superseded: true }),
            makeCheck({
              id: "c-2",
              result: {
                position: 2,
                evidenceSha256: EVIDENCE_SHA,
                observedAt: "2026-12-23T05:55:00.000Z",
                matches: true,
              },
            }),
          ],
        }),
      ],
      nowMs: NOW_MS,
    });
    expect(verifiedOp).toMatchObject({
      status: "completed",
      progress: 5,
      tone: "",
      completed: true,
    });

    const rejectedOp: TeamOperation = { ...BASE_OP, status: "rejected", decision: DECISION };
    expect(
      summarizeCommandRequestProgress({
        sourceId: SOURCE_ID,
        tasks: [],
        operations: [rejectedOp],
        nowMs: NOW_MS,
      }),
    ).toMatchObject({ status: "cancelled", progress: 2, tone: "rose", completed: false });

    const revokedOp: TeamOperation = {
      ...BASE_OP,
      status: "revoked",
      approval: APPROVAL,
      decision: DECISION,
    };
    expect(
      summarizeCommandRequestProgress({
        sourceId: SOURCE_ID,
        tasks: [],
        operations: [revokedOp],
        nowMs: NOW_MS,
      }),
    ).toMatchObject({ status: "cancelled", progress: 3, tone: "rose", completed: false });

    const needsReviewOp: TeamOperation = {
      ...BASE_OP,
      status: "needs_review",
      approval: APPROVAL,
      execution: { memberId: MEMBER_ID, at: "2026-12-23T05:20:00.000Z" },
    };
    expect(
      summarizeCommandRequestProgress({
        sourceId: SOURCE_ID,
        tasks: [],
        operations: [needsReviewOp],
        nowMs: NOW_MS,
      }),
    ).toMatchObject({
      status: "blocked",
      progress: 4,
      tone: "rose",
      completed: false,
      blocked: true,
      pendingApprovals: 1,
    });

    const conflictedOp: TeamOperation = {
      ...BASE_OP,
      status: "conflicted",
      approval: APPROVAL,
      execution: { memberId: MEMBER_ID, at: "2026-12-23T05:20:00.000Z", observed: OBSERVED },
    };
    expect(
      summarizeCommandRequestProgress({
        sourceId: SOURCE_ID,
        tasks: [],
        operations: [conflictedOp],
        nowMs: NOW_MS,
      }),
    ).toMatchObject({ status: "blocked", progress: 4, tone: "rose", completed: false });

    const mutatedNonTarget = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [],
      operations: [
        makeCompletedOp({
          orderReadback: {
            observedPosition: 2,
            expectedPosition: 2,
            observedValue: 10,
            nonTargetFieldsPreserved: false,
          },
        }),
      ],
      nowMs: NOW_MS,
    });
    expect(mutatedNonTarget).toMatchObject({
      status: "blocked",
      progress: 4,
      tone: "rose",
      completed: false,
    });
  });

  it("requires both tasks and operations to finish before marking mixed requests completed", () => {
    const runningWithDoneOp = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [makeTask({ status: "running" })],
      operations: [makeCompletedOp()],
      nowMs: NOW_MS,
    });
    expect(runningWithDoneOp).toMatchObject({
      status: "running",
      progress: 3,
      tone: "amber",
      completed: false,
    });

    const approvedTaskWithPendingOp = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [makeTask({ status: "approved" })],
      operations: [{ ...BASE_OP, status: "pending" }],
      nowMs: NOW_MS,
    });
    expect(approvedTaskWithPendingOp).toMatchObject({
      status: "pendingReview",
      progress: 2,
      tone: "amber",
      completed: false,
      pendingApprovals: 1,
    });

    const allFinished = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [makeTask({ status: "approved" })],
      operations: [makeCompletedOp()],
      nowMs: NOW_MS,
    });
    expect(allFinished).toMatchObject({
      status: "completed",
      progress: 5,
      tone: "",
      completed: true,
    });
  });

  it("never reports approved tasks as completed while operations are loading or failed", () => {
    const loadingApproved = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [makeTask({ status: "approved" })],
      operations: [makeCompletedOp()],
      operationsState: "loading",
      nowMs: NOW_MS,
    });
    expect(loadingApproved).toMatchObject({
      status: "verifying",
      progress: 4,
      tone: "amber",
      completed: false,
      operations: [],
    });

    const loadingEmpty = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [],
      operations: [],
      operationsState: "loading",
      nowMs: NOW_MS,
    });
    expect(loadingEmpty).toMatchObject({
      status: "verifying",
      progress: 1,
      tone: "amber",
      completed: false,
    });

    const loadingRunningTask = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [makeTask({ status: "running" })],
      operations: [],
      operationsState: "loading",
      nowMs: NOW_MS,
    });
    expect(loadingRunningTask).toMatchObject({
      status: "running",
      progress: 3,
      tone: "amber",
      completed: false,
    });

    const failedApproved = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [makeTask({ status: "approved" })],
      operations: [makeCompletedOp()],
      operationsState: "error",
      nowMs: NOW_MS,
    });
    expect(failedApproved).toMatchObject({
      status: "operationsError",
      progress: 4,
      tone: "rose",
      completed: false,
      blocked: true,
      operations: [],
    });

    const failedEmpty = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [],
      operations: [],
      operationsState: "error",
      nowMs: NOW_MS,
    });
    expect(failedEmpty).toMatchObject({
      status: "operationsError",
      progress: 1,
      tone: "rose",
      completed: false,
      blocked: true,
    });
  });
});

describe("fetchSourceOperations", () => {
  const OP_1_ID = "77777777-7777-4777-8777-777777777771";
  const OP_2_ID = "77777777-7777-4777-8777-777777777772";
  const OP_OTHER_ID = "77777777-7777-4777-8777-777777777773";

  it("paginates with before for the same sourceMessageId, preserves signal, and filters foreign operations", async () => {
    const queries: string[] = [];
    const seenSignals: Array<AbortSignal | undefined> = [];
    const controller = new AbortController();
    const pages = [
      {
        items: [
          makeCompletedOp({ id: OP_1_ID }),
          makeCompletedOp({ id: OP_OTHER_ID, sourceMessageId: OTHER_SOURCE_ID }),
        ],
        nextBefore: OP_1_ID,
      },
      {
        items: [{ ...BASE_OP, id: OP_2_ID, status: "pending" as const }],
      },
    ];
    let index = 0;

    const result = await fetchSourceOperations(
      SOURCE_ID,
      async (query, pageSignal) => {
        queries.push(query.toString());
        seenSignals.push(pageSignal);
        return pages[index++];
      },
      controller.signal,
    );

    expect(queries).toEqual([
      `sourceMessageId=${SOURCE_ID}`,
      `sourceMessageId=${SOURCE_ID}&before=${OP_1_ID}`,
    ]);
    expect(seenSignals).toEqual([controller.signal, controller.signal]);
    expect(result.map((item) => item.id)).toEqual([OP_1_ID, OP_2_ID]);

    const summary = summarizeCommandRequestProgress({
      sourceId: SOURCE_ID,
      tasks: [makeTask({ status: "approved" })],
      operations: result,
      operationsState: "ready",
      nowMs: NOW_MS,
    });
    expect(summary).toMatchObject({
      status: "pendingReview",
      progress: 2,
      completed: false,
      pendingApprovals: 1,
    });
  });

  it("stops pagination when AbortSignal is aborted between pages", async () => {
    const controller = new AbortController();
    let calls = 0;
    await expect(
      fetchSourceOperations(
        SOURCE_ID,
        async () => {
          calls += 1;
          controller.abort();
          return {
            items: [makeCompletedOp({ id: OP_1_ID })],
            nextBefore: OP_1_ID,
          };
        },
        controller.signal,
      ),
    ).rejects.toThrow();
    expect(calls).toBe(1);
  });

  it("rejects repeated nextBefore cursors so pagination cannot loop or truncate silently", async () => {
    await expect(
      fetchSourceOperations(SOURCE_ID, async () => ({
        items: [makeCompletedOp({ id: OP_1_ID })],
        nextBefore: OP_1_ID,
      })),
    ).rejects.toThrow("TEAM_OPERATIONS_PAGINATION_LOOP");
  });
});
