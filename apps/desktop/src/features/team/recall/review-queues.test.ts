import type { TeamChatRecallUse } from "@agentdesk/shared";
import { expect, it } from "vite-plus/test";
import { reviewQueues } from "./review-queues";

const pending: TeamChatRecallUse = {
  entryId: "lesson",
  seq: 3,
  messageId: "new",
  replyId: "reply",
  reaskOf: "original",
  agent: "Agent",
  connectionId: "first",
  status: "replied",
  version: 2,
  currentVersion: 2,
  validity: "current",
  updatedAt: "2026-12-27T00:00:00Z",
  review: { state: "pending" },
};
const receipt = {
  roomId: "room",
  messageId: "other-original",
  questionId: "other",
  replyId: "other-reply",
  entryId: pending.entryId,
  connectionId: "second",
  version: 1,
  expectedVersion: 2,
  reviewerId: "owner",
  reviewedAt: pending.updatedAt,
  decision: { outcome: "unresolved", reason: "wrongUnit" } as const,
};
const unresolved: TeamChatRecallUse = {
  ...pending,
  seq: 4,
  connectionId: receipt.connectionId,
  reaskOf: receipt.messageId,
  messageId: receipt.questionId,
  replyId: receipt.replyId,
  review: { state: "recorded", receipt },
};

it("separates connections, excludes other lessons and counts a reask only once", () => {
  const original = {
    ...pending,
    messageId: "original",
    seq: 1,
    reaskOf: undefined,
    review: undefined,
  };
  const rows = [original, pending, unresolved, { ...pending, entryId: "another" }];
  const queues = reviewQueues(rows, pending.entryId);
  expect(queues.all).toEqual([unresolved, pending, original]);
  expect(queues.pending).toEqual([pending]);
  expect(queues.unresolved).toEqual([unresolved]);
  expect(rows[0]).toBe(original);
});

it("keeps old, locked, resolved and incomplete rows out of both follow-up lists", () => {
  const input: TeamChatRecallUse[] = [
    { ...pending, replyId: undefined },
    { ...pending, status: "cancelled" },
    { ...pending, reaskOf: undefined },
    { ...pending, review: undefined },
    { ...pending, validity: "withdrawn" },
    { ...unresolved, validity: "inactive" },
    { ...unresolved, currentVersion: 3 },
    { ...unresolved, review: { state: "locked" } },
    { ...unresolved, review: { state: "history", receipt } },
    {
      ...unresolved,
      review: { state: "recorded", receipt: { ...receipt, decision: { outcome: "resolved" } } },
    },
  ];
  const queues = reviewQueues(input, pending.entryId);
  expect(queues.all).toHaveLength(input.length);
  expect(queues.pending).toEqual([]);
  expect(queues.unresolved).toEqual([]);
});
