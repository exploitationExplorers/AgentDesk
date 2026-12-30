import { describe, expect, it, vi } from "vite-plus/test";
import { type TeamConnection, createTeamClient } from "../src/team/team-client";
import {
  createTeamCollaboration,
  prepareChatDraft,
  type ChatLine,
} from "../src/team/team-collaboration";
import type { TeamFetch } from "../src/team/team-http";

const connection: TeamConnection = {
  origin: "https://team.example",
  roomId: "room",
  roomName: "Trial",
  memberId: "ops",
  token: "project-session",
};
const signal = new AbortController().signal;
const now = new Date().toISOString();
const targetId = "181c226b-41dd-4ae4-8bcc-4cce9f3900c7";
const other = "58607ca5-ee74-4d28-b036-0a9e64e422ff";
const listener = {
  id: targetId,
  name: "Editor",
  connectedAt: now,
  expiresAt: new Date(Date.now() + 180000).toISOString(),
  chatSeenAt: now,
  listenerExpiresAt: new Date(Date.now() + 60000).toISOString(),
  chatMode: "listen",
  workerCapabilities: { extra: "runner metadata" },
};
const member = {
  id: "ops",
  role: "member",
  businessRole: "operations",
  roomId: "room",
  name: "Alex",
  revoked: false,
};
const delivery = {
  connectionId: targetId,
  name: "Editor",
  status: "queued" as const,
  updatedAt: now,
};
const line: ChatLine = {
  id: other,
  roomId: "room",
  authorKind: "human",
  authorId: "ops",
  content: "Please review",
  seq: 1,
  createdAt: now,
  deliveries: [delivery],
};
const post = { requestId: "id", content: line.content, targetId };
const receipt = { ...line, mentionConnectionIds: [targetId], mentionIds: [] };
const snapshot = {
  room: { id: "room", name: "Trial", ownerId: "owner", goal: "Try", createdAt: now },
  me: member,
  tasks: [],
  members: [{ ...member, connections: [listener, { ...listener, id: other, chatMode: "mcp" }] }],
  messages: [
    { ...line, internal: "private" },
    { ...line, seq: 2, id: "system", authorKind: "system" },
  ],
};
function client(response: unknown, status = 200) {
  const send = vi
    .fn<TeamFetch>()
    .mockResolvedValue({ ok: status === 200, status, json: async () => response });
  return { send, chat: createTeamCollaboration(send), team: createTeamClient(send) };
}

describe("team collaboration on mobile", () => {
  it("keeps chat out of task snapshots, drops worker fields and never announces MCP as listening", async () => {
    const { team } = client(snapshot);
    expect((await team.room(connection)).discussion).toBeUndefined();
    const result = await team.room(connection, signal, true);
    expect(result.messages).toEqual([]);
    expect(result.discussion?.messages).toEqual([line]);
    expect(result.discussion?.listeners).toHaveLength(1);
    expect(result.discussion?.listeners[0]).toMatchObject({ id: targetId, owner: "Alex" });
    expect(JSON.stringify(result)).not.toMatch(/runner metadata|private/);
  });
  it("filters expired, revoked and not-yet-polling agents and caps the newest first", async () => {
    const connections = [
      { ...listener, listenerExpiresAt: "2021-01-01T00:00:00Z" },
      { ...listener, id: other, chatSeenAt: undefined },
    ];
    const messages = Array.from({ length: 45 }, (_, i) => ({ ...line, id: String(i), seq: i + 1 }));
    const { team } = client({
      ...snapshot,
      messages,
      members: [
        { ...member, connections },
        { ...member, id: "other", revoked: true, connections: [listener] },
      ],
    });
    const result = await team.room(connection, signal, true);
    expect(result.discussion?.listeners).toEqual([]);
    expect(result.discussion?.messages).toHaveLength(40);
    expect(result.discussion?.messages[0]?.seq).toBe(45);
  });
  it("rejects mixed-room chat before presenting any text", async () => {
    const { team } = client({ ...snapshot, messages: [line, { ...line, roomId: "another" }] });
    await expect(team.room(connection, signal, true)).rejects.toThrow("unavailable");
  });
  it("cannot upgrade a device credential into group or assistant access", async () => {
    const { send, chat, team } = client(snapshot);
    const device = { ...connection, deviceId: "paired", portal: true as const };
    expect((await team.room(device, signal, true)).discussion).toBeUndefined();
    await expect(chat.ask(device, "Hello", [], signal)).rejects.toThrow();
    await expect(chat.send(device, post, signal)).rejects.toThrow();
    await expect(chat.stop(device, line, targetId, signal)).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("asks privately using only bounded history and returns a draft without posting it", async () => {
    const reply = { kind: "request", answer: "Consider", draft: "Campaign" };
    const { send, chat } = client({ modelId: "test", reply });
    const history = Array.from({ length: 6 }, (_, i) => ({
      question: String(i),
      answer: "a".repeat(2000),
    }));
    expect(await chat.ask(connection, "  write  ", history, signal)).toEqual(reply);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      "https://team.example/team-api/v1/conversation",
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        credentials: "omit",
        body: JSON.stringify({
          question: "write",
          history: history
            .slice(-4)
            .map(({ question }) => ({ question, answer: "a".repeat(1600) })),
        }),
      }),
    );
  });
  it("uses a fresh id on changed text or recipient but identical retries retain it", () => {
    const next = vi.fn(() => "next");
    expect(prepareChatDraft(post, " Please review  ", targetId, next)).toBe(post);
    expect(next).not.toHaveBeenCalled();
    expect(prepareChatDraft(post, "New", targetId, next).requestId).toBe("next");
    expect(prepareChatDraft(post, post.content, undefined, next).requestId).toBe("next");
    expect(next).toHaveBeenCalledTimes(2);
  });
  it("only sends the explicit single target and validates the returned delivery", async () => {
    const { send, chat } = client(receipt);
    const extra = {
      ...post,
      broadcastAgents: true,
      reviewConnectionId: other,
      knowledgeMode: "summary",
    };
    expect(await chat.send(connection, extra, signal)).toBe(line.id);
    expect(JSON.parse(send.mock.calls[0]?.[1].body ?? "null")).toEqual({
      requestId: "id",
      content: post.content,
      mentionConnectionIds: [targetId],
      mentionIds: [],
    });
  });
  it("does not silently truncate an addressed brief at the agent inbox boundary", async () => {
    const { send, chat } = client(receipt);
    await expect(
      chat.send(connection, { ...post, content: "a".repeat(4001) }, signal),
    ).rejects.toThrow("unavailable");
    expect(send).not.toHaveBeenCalled();
  });
  it("sends plain text to the group without mentioning agents", async () => {
    const { send, chat } = client({ ...line, deliveries: undefined, mentionIds: [] });
    await chat.send(connection, { requestId: "plain", content: post.content }, signal);
    expect(JSON.parse(send.mock.calls[0]?.[1].body ?? "null")).toEqual({
      requestId: "plain",
      content: post.content,
      mentionIds: [],
    });
    await expect(
      client(receipt).chat.send(connection, { requestId: "plain", content: post.content }, signal),
    ).rejects.toThrow();
  });
  it.each([
    { roomId: "wrong" },
    { authorId: "wrong" },
    { content: "different" },
    { authorKind: "agent" },
    { broadcastAgents: true },
    { mentionConnectionIds: [other] },
    { deliveries: [] },
    { deliveries: [delivery, { ...delivery, connectionId: other }] },
  ])("rejects mismatched acknowledgements %o", async (patch) => {
    await expect(
      client({ ...receipt, ...patch }).chat.send(connection, post, signal),
    ).rejects.toThrow("unavailable");
  });
  it("only stops the active member's pending delivery", async () => {
    const { send, chat } = client({ ok: true });
    await expect(
      chat.stop(connection, { ...line, authorId: "other" }, targetId, signal),
    ).rejects.toThrow();
    await expect(chat.stop(connection, line, other, signal)).rejects.toThrow();
    await expect(
      chat.stop(
        connection,
        { ...line, deliveries: [{ ...delivery, status: "replied" }] },
        targetId,
        signal,
      ),
    ).rejects.toThrow();
    await chat.stop(connection, line, targetId, signal);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      "https://team.example/team-api/v1/chat/cancel",
      expect.objectContaining({
        body: JSON.stringify({ messageId: line.id, connectionId: targetId }),
      }),
    );
  });
  it("distinguishes session revocation from missing planner grants and ignores aborted work", async () => {
    await expect(client({}, 401).chat.ask(connection, "custom", [], signal)).rejects.toThrow(
      "sessionExpired",
    );
    await expect(client({}, 403).chat.ask(connection, "custom", [], signal)).rejects.toThrow(
      "unavailable",
    );
    const { send, chat } = client(receipt);
    await expect(chat.send(connection, post, AbortSignal.abort())).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
});
