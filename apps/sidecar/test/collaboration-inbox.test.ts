import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { CollaborationMessage, InboxSeat } from "@agentdesk/shared";
import { businessDatabase } from "../src/db/business-database";
import { openDatabase, type DbHandle } from "../src/db/client";
import { CollaborationService } from "../src/services/collaboration";
import { CollaborationInbox } from "../src/services/collaboration-inbox";
import { sqliteDocuments } from "../src/services/storage/async-documents";

let database: DbHandle;
let chat: CollaborationService;
let inbox: CollaborationInbox;
let roomId: string;
const run = vi.fn();

beforeEach(async () => {
  database = openDatabase(":memory:");
  chat = new CollaborationService(
    database.db,
    { list: () => [], validateSelection: vi.fn() },
    { run },
    { get: async () => undefined },
  );
  await chat.ready;
  inbox = new CollaborationInbox(
    businessDatabase(database.raw),
    sqliteDocuments(database.db, "collaboration_rooms"),
    sqliteDocuments(database.db, "collaboration_members"),
    sqliteDocuments(database.db, "collaboration_messages"),
  );
  roomId = (await inbox.open("Design and engineering", "Local only")).id;
});
afterEach(async () => {
  await chat.dispose();
  database.close();
});

function pending(seat: InboxSeat) {
  return inbox.handle({ action: "pending", seat });
}
function reply(seat: InboxSeat, to: number, content: string) {
  return inbox.handle({ action: "reply", seat, to, content });
}

it("reopens the same isolated room without enabling automatic model execution", async () => {
  await inbox.open("New name", "New topic");
  expect(await chat.listRooms()).toHaveLength(1);
  const members = await chat.listMembers();
  expect(members).toHaveLength(2);
  expect(members.every((member) => !member.available)).toBe(true);
  await expect(chat.discuss(roomId, { requestId: "discussion", content: "Run" })).rejects.toThrow();
  expect(run).not.toHaveBeenCalled();
  expect((await chat.detail(roomId)).messages).toHaveLength(0);
});

it("prioritizes selected or typed mentions, then quoted authors, then specialization", async () => {
  for (const [index, content] of [
    "调整页面动效",
    "Review API",
    "UI and database",
    "@gemini test",
    "layout",
  ].entries()) {
    await chat.postMessage(roomId, {
      requestId: String(index),
      content,
      mentionIds: index === 4 ? ["local-inbox:codex"] : [],
    });
  }
  expect((await pending("gemini")).messages.map((item) => item.seq)).toEqual([1, 3, 4]);
  expect((await pending("codex")).messages.map((item) => item.seq)).toEqual([2, 3, 5]);
  await expect(reply("codex", 1, "no")).rejects.toThrow("INBOX_INVALID_TARGET");
  await reply("gemini", 1, "Preview ready");
  const { messages } = await chat.detail(roomId);
  expect(messages[5]?.replyToId).toBe(messages[0]?.id);
  await chat.postMessage(roomId, {
    requestId: "quote",
    content: "One more test",
    replyToId: messages[5]?.id,
  });
  expect((await pending("gemini")).messages.map((item) => item.seq)).toEqual([3, 4, 7]);
  expect((await pending("codex")).messages.map((item) => item.seq)).toEqual([2, 3, 5]);
});

it("serializes retries and explicit handoffs alongside browser writes", async () => {
  await reply("codex", 0, "@Gemini design");
  await Promise.all([
    reply("gemini", 1, "@Codex review"),
    reply("gemini", 1, "@Codex review"),
    chat.postMessage(roomId, { requestId: "user", content: "layout" }),
  ]);
  const { messages } = await inbox.handle({ action: "read", seat: "codex" });
  expect(messages.map((item) => item.seq)).toEqual([1, 2, 3]);
  expect((await pending("codex")).messages).toMatchObject([{ sender: "gemini", replyTo: 1 }]);
  await expect(reply("gemini", 1, "different")).rejects.toThrow("INBOX_ALREADY_REPLIED");
  await expect(reply("codex", 1, "self")).rejects.toThrow("INBOX_INVALID_TARGET");
  await expect(reply("codex", 99, "unknown")).rejects.toThrow("INBOX_INVALID_TARGET");
});

it("keeps other rooms and unsafe content out of the bridge, including retries", async () => {
  await chat.postMessage(roomId, { requestId: "secret", content: "password: test-only-value" });
  const [message] = (await chat.detail(roomId)).messages;
  await sqliteDocuments<CollaborationMessage>(database.db, "collaboration_messages").put({
    ...message!,
    id: "other",
    roomId: "private",
    content: "other room",
  });
  expect((await inbox.handle({ action: "read", seat: "codex" })).messages).toMatchObject([
    { content: "[REDACTED]" },
  ]);
  expect((await pending("codex")).messages).toHaveLength(0);
  await expect(reply("codex", 1, "unsafe parent")).rejects.toThrow("INBOX_INVALID_TARGET");
  await expect(reply("gemini", 0, "password: test-only-value")).rejects.toThrow("INBOX_REJECTED");
  await expect(
    inbox.handle({ action: "read", seat: "gemini", roomId: "private" }),
  ).rejects.toThrow();
  await expect(
    inbox.handle({ action: "reply", seat: "owner", to: 0, content: "x" }),
  ).rejects.toThrow();
});

it("resumes at the last visible sequence without skipping a page", async () => {
  for (let index = 0; index < 21; index++)
    await chat.postMessage(roomId, { requestId: String(index), content: "UI" });
  const first = await pending("gemini");
  expect(first.more).toBe(true);
  expect(first.messages).toHaveLength(20);
  expect(
    await inbox.handle({ action: "pending", seat: "gemini", after: first.messages.at(-1)?.seq }),
  ).toMatchObject({ more: false, messages: [{ seq: 21 }] });
});
