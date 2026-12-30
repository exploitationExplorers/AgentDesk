import type { TeamMessage } from "@agentdesk/shared";
import { describe, expect, it } from "vite-plus/test";
import { groupTeamActivity } from "./team-chat-activity";

function activity(seq: number, patch: Partial<TeamMessage> = {}): TeamMessage {
  return {
    roomId: "room",
    id: String(seq),
    seq,
    authorKind: "system",
    authorId: "owner",
    content: "Connected",
    mentionIds: [],
    createdAt: "2026-12-26T09:00:00Z",
    ...patch,
  };
}

describe("groupTeamActivity", () => {
  it("groups only contiguous runs, preserves message identity and never changes the source", () => {
    const short = [activity(1), activity(2)];
    const group = [activity(4), activity(5), activity(6)];
    const other = activity(7, { roomId: "other" });
    const source = Object.freeze([...short, ...group, other]);
    const rows = groupTeamActivity(source);
    expect(rows).toEqual([...short, group, other]);
    rows.flat().forEach((message, index) => expect(message).toBe(source[index]));
  });

  it("leaves the target and source of an evidence link independently addressable", () => {
    const messages = [1, 2, 3, 4, 5].map((seq) => activity(seq));
    messages.push(activity(6, { replyToId: "3" }), activity(7), activity(8));
    expect(groupTeamActivity(messages)).toEqual(messages);
  });

  const exceptions: Partial<TeamMessage>[] = [
    { authorKind: "human" },
    { authorKind: "agent" },
    { mentionIds: ["member"] },
    { taskId: "task" },
    { deliveries: [{ name: "A", connectionId: "A", status: "failed", updatedAt: "now" }] },
    { importReceipt: { id: "import", stage: "failed", fixes: 0, warnings: 1, rows: 1 } },
    {
      operationReceipt: {
        operationId: "order",
        status: "pending",
        tool: "record.order.update",
        environment: "test",
        restoration: false,
      },
    },
  ];
  it.each(exceptions)("keeps a non-audit message visible between short runs (%#)", (patch) => {
    const messages = [activity(1), activity(2), activity(3, patch), activity(4), activity(5)];
    expect(groupTeamActivity(messages)).toEqual(messages);
  });
});
