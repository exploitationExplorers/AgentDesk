import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { MemoryOsService } from "../src/services/memory-os";
import { personalEncoderConfig } from "../src/services/memory-os-encoder";

const databases: ReturnType<typeof openDatabase>[] = [];
afterEach(() => {
  databases.splice(0).forEach((db) => db.close());
  vi.restoreAllMocks();
});
const model = "example:local";
const url = "http://127.0.0.1:11434";
const query = { query: "vacation" };
const vector = (axis: number, length = 64) =>
  Array.from({ length }, (_, index) => (index === axis ? 2 : 0));
function setup() {
  const db = openDatabase(":memory:");
  databases.push(db);
  const send = vi.fn<typeof fetch>().mockImplementation(async (_, init) => {
    const { input } = JSON.parse(String(init?.body)) as { input: string[] };
    return Response.json({
      model,
      embeddings: input.map((text) =>
        vector(text.includes("休假") || text === query.query ? 0 : 1),
      ),
    });
  });
  const config = { ollamaBaseUrl: url, ollamaModel: model, send };
  const os = new MemoryOsService(db.raw, undefined, { embedding: config });
  const create = (title: string, overrides: Record<string, unknown> = {}) =>
    os.store.upsertNode({ title, kind: "decision", content: "unrelated", ...overrides }).node;
  const node = create("休假", { content: "须提前申请" });
  const cached = () => db.raw.prepare("SELECT node_id FROM memory_os_semantic_cache").all();
  return { db, os, send, config, node, create, cached };
}

describe("local personal memory encoder", () => {
  it("only encodes visible personal records and reuses unchanged vectors across restarts", async () => {
    const { os, send, create, node, db, config } = setup();
    create("private", { namespace: "other" });
    create("shared", { scope: "team_project" });
    create("retired", { invalidAt: "2020-01-01T00:00:00Z", validFrom: "2019-01-01T00:00:00Z" });
    create("future", { validFrom: "2099-01-01T00:00:00Z" });
    const result = await os.recall(query);
    expect(result).toMatchObject({
      usedModel: false,
      retrieval: { mode: "semantic", model, indexed: 1, total: 1 },
      recalledNodes: [{ id: node.id }],
    });
    const [endpoint, request] = send.mock.calls[0]!;
    expect(String(endpoint)).toBe(`${url}/api/embed`);
    expect(request?.redirect).toBe("error");
    expect(JSON.parse(String(request?.body))).toEqual({
      model,
      input: [query.query, "休假 须提前申请"],
    });
    const restarted = new MemoryOsService(db.raw, undefined, { embedding: config });
    await restarted.recall(query);
    expect(JSON.parse(String(send.mock.calls[1]![1]?.body)).input).toEqual([query.query]);
    await os.recall({ ...query, scope: "team_project" });
    await os.recall({ ...query, namespace: "empty" });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("bounds cold batches, catches up, and invalidates edits and archives immediately", async () => {
    const { os, create, node, cached } = setup();
    for (let index = 0; index < 12; index++) create(`Doc ${index}`);
    expect((await os.recall(query)).retrieval).toMatchObject({
      mode: "partial",
      indexed: 12,
      total: 13,
    });
    expect((await os.recall(query)).retrieval).toMatchObject({
      mode: "semantic",
      indexed: 13,
      total: 13,
    });
    os.patchNode(node.id, { content: "更正" });
    expect(cached()).toHaveLength(12);
    expect((await os.recall(query)).brief).toContain("更正");
    os.patchNode(node.id, { status: "archived" });
    expect(cached()).toHaveLength(12);
    expect((await os.recall(query)).brief).not.toContain("更正");
  });

  it("does not cache or return stale results when a user changes memory during inference", async () => {
    const { os, send, node, cached } = setup();
    send.mockImplementationOnce(async () => {
      os.patchNode(node.id, { status: "archived" });
      return Response.json({ model, embeddings: [vector(0), vector(0)] });
    });
    expect(await os.recall(query)).toMatchObject({ recalledNodes: [], citationId: null });
    expect(cached()).toHaveLength(0);
  });

  it("rechecks the memory policy before writing the batch", async () => {
    const { db, os, send, cached } = setup();
    send.mockImplementationOnce(async () => {
      db.raw
        .prepare("INSERT OR REPLACE INTO memory_controls (id,value) VALUES ('policy',?)")
        .run(JSON.stringify({ enabled: false }));
      return Response.json({ model, embeddings: [vector(0), vector(0)] });
    });
    await expect(os.recall(query)).rejects.toThrow("MEMORY_DISABLED");
    expect(cached()).toHaveLength(0);
  });
  it.each([
    { model, embeddings: [vector(0)] },
    { model, embeddings: [vector(-1), vector(0)] },
    { model, embeddings: [vector(0), vector(0, 65)] },
    { model: "wrong", embeddings: [vector(0), vector(0)] },
    { model, embeddings: [vector(0), [...vector(0), null]] },
  ])("falls back to the original index on invalid response %#", async (response) => {
    const { os, send, node, cached } = setup();
    send.mockResolvedValueOnce(Response.json(response));
    expect(await os.recall({ query: node.title })).toMatchObject({
      retrieval: { mode: "fallback", indexed: 0 },
      recalledNodes: [{ id: node.id }],
    });
    expect(cached()).toHaveLength(0);
  });

  it("does not dispatch to external, redirected or cloud providers", async () => {
    const { os, config, send } = setup();
    expect(personalEncoderConfig({})).toBeUndefined();
    for (const endpoint of [
      "https://example.org",
      "http://127.0.0.1:11434@example.org",
      "http://localhost:11434",
      "http://127.0.0.1:11434/path",
    ]) {
      config.ollamaBaseUrl = endpoint;
      expect((await os.recall(query)).retrieval?.mode).toBe("fallback");
    }
    config.ollamaBaseUrl = url;
    config.ollamaModel = "example:cloud";
    await os.recall(query);
    expect(send).not.toHaveBeenCalled();
  });

  it("handles timeouts without swallowing user cancellation or strengthening an uncited result", async () => {
    const { os, send, cached, node } = setup();
    const deadline = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(deadline.signal);
    send.mockImplementationOnce(() => new Promise(() => deadline.abort()));
    expect((await os.recall({ query: "unrelated question" })).retrieval?.mode).toBe("fallback");
    const before = os.store.getNode(node.id);
    const controller = new AbortController();
    send.mockImplementationOnce(() => new Promise(() => controller.abort()));
    await expect(os.recall({ query: node.title }, controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(cached()).toHaveLength(0);
    expect(os.store.getNode(node.id)).toEqual(before);
  });
});

describe("long personal memory passages", () => {
  it("finds the final clause through semantic recall after restart and invalidates every passage on edit", async () => {
    const { db, os, node: seed, create, send, config } = setup();
    os.patchNode(seed.id, { status: "archived" });
    const node = create("Handbook", { content: "资".repeat(1998) + "休假" });
    const result = await os.recall(query);
    expect(result.recalledNodes[0]?.id).toBe(node.id);
    const texts = JSON.parse(String(send.mock.calls[0]![1]?.body)).input as string[];
    expect(texts.length).toBeLessThanOrEqual(13);
    expect(texts.at(-1)).toContain("休假");
    expect(texts[1]).not.toContain("休假");
    const restarted = new MemoryOsService(db.raw, undefined, { embedding: config });
    expect((await restarted.recall(query)).recalledNodes[0]?.id).toBe(node.id);
    expect(JSON.parse(String(send.mock.calls[1]![1]?.body)).input).toEqual([query.query]);
    restarted.patchNode(node.id, { content: "资".repeat(1998) + "出差" });
    expect((await restarted.recall(query)).recalledNodes.map((item) => item.id)).not.toContain(
      node.id,
    );
    expect(JSON.parse(String(send.mock.calls[2]![1]?.body)).input.at(-1)).toContain("出差");
  });
  it("indexes complete revisions within a bounded batch and never commits part of a long note", async () => {
    const { os, node, create, send, cached } = setup();
    os.patchNode(node.id, { content: "甲".repeat(2000) });
    create("Second", { content: "乙".repeat(2000) });
    expect((await os.recall(query)).retrieval).toMatchObject({
      mode: "partial",
      indexed: 1,
      total: 2,
    });
    expect(cached()).toHaveLength(1);
    expect((await os.recall(query)).retrieval).toMatchObject({
      mode: "semantic",
      indexed: 2,
      total: 2,
    });
    for (const [, request] of send.mock.calls)
      expect(JSON.parse(String(request?.body)).input).toHaveLength(13);
  });
});

it("includes a full-length note on the first query even with a short neighbor", async () => {
  const { os, node, create, send } = setup();
  os.patchNode(node.id, { status: "archived" });
  const long = create("Policy", { content: "甲".repeat(1998) + "休假" });
  create("Other");
  const result = await os.recall(query);
  expect(result.retrieval).toMatchObject({ mode: "semantic", indexed: 2, total: 2 });
  expect(result.recalledNodes[0]?.id).toBe(long.id);
  for (const [, request] of send.mock.calls)
    expect(JSON.parse(String(request?.body)).input.length).toBeLessThanOrEqual(13);
});

it("discards both batches if personal memory is disabled while encoding the tail", async () => {
  const { db, os, create, node, send, cached } = setup();
  os.patchNode(node.id, { content: "甲".repeat(2000) });
  create("Neighbor");
  let calls = 0;
  send.mockImplementation(async (_, init) => {
    const request = JSON.parse(String(init?.body)) as { input: string[] };
    if (++calls === 2)
      db.raw
        .prepare("INSERT OR REPLACE INTO memory_controls (id,value) VALUES ('policy',?)")
        .run(JSON.stringify({ enabled: false }));
    return Response.json({ model, embeddings: request.input.map(() => vector(0)) });
  });
  await expect(os.recall(query)).rejects.toThrow("MEMORY_DISABLED");
  expect(calls).toBe(2);
  expect(cached()).toHaveLength(0);
});
