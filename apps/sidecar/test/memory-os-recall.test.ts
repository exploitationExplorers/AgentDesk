import type { completeTextResult, ModelResolver } from "@agentdesk/agent-core";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { memoryOsRoutes } from "../src/http/routes/memory-os";
import { MemoryService } from "../src/services/memory";
import { MemoryOsService } from "../src/services/memory-os";

const closeDatabases: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  closeDatabases.splice(0).forEach((close) => close());
});
const request = { query: "checkout", useLibrarianModel: true };
const answer = { text: "Model answer about checkout", stopReason: "stop" } as const;

function setup() {
  const db = openDatabase(":memory:");
  closeDatabases.push(() => db.close());
  const candidates = [{}, {}] as Awaited<ReturnType<ModelResolver["resolve"]>>;
  const resolve = vi.fn<ModelResolver["resolve"]>().mockResolvedValue(candidates);
  const complete = vi.fn<typeof completeTextResult>().mockResolvedValue(answer);
  const os = new MemoryOsService(db.raw, { resolve }, { complete });
  const memory = new MemoryService(db.raw, { resolve });
  const { node } = os.store.upsertNode({
    kind: "decision",
    title: "Checkout",
    content: "Use delivery option A",
    triggerPhrase: request.query,
  });
  return { os, memory, resolve, candidates, complete, node };
}

describe("personal recall authorization", () => {
  it("keeps omitted consent local on both the HTTP and tool entry points", async () => {
    const { os, resolve } = setup();
    const routes = memoryOsRoutes(os);
    const query = { query: request.query };
    for (const [url, body] of [
      ["/recall", query],
      ["/mcp-call", { tool: "memory_recall_brief", arguments: query }],
    ] as const) {
      const response = await routes.request(url, { method: "POST", body: JSON.stringify(body) });
      expect(await response.json()).toMatchObject({
        brief: expect.stringContaining("option A"),
        usedModel: false,
      });
    }
    expect(resolve).not.toHaveBeenCalled();
  });

  it("only dispatches to the first model and never carries consent to the next recall", async () => {
    const { os, complete, candidates } = setup();
    const result = await os.recall(request);
    expect(result).toMatchObject({ brief: answer.text, usedModel: true });
    expect(complete.mock.calls[0]![0].models).toEqual(candidates.slice(0, 1));
    expect((await os.recall({ query: request.query })).usedModel).toBe(false);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("rechecks cloud permission before sending and before recording the response", async () => {
    const { os, memory, resolve, candidates, complete } = setup();
    resolve.mockImplementationOnce(async () => {
      memory.updatePolicy({ allowCloudExtraction: false });
      return candidates;
    });
    expect((await os.recall(request)).usedModel).toBe(false);
    expect(complete).not.toHaveBeenCalled();
    memory.updatePolicy({ allowCloudExtraction: true });
    complete.mockImplementationOnce(async () => {
      memory.updatePolicy({ allowCloudExtraction: false });
      return answer;
    });
    expect((await os.recall(request)).usedModel).toBe(false);
    expect(JSON.stringify(os.snapshot().citations)).not.toContain(answer.text);
  });

  it.each(["resolver", "provider"])("cancels a stalled %s without citations", async (stage) => {
    const { os, resolve, complete, node } = setup();
    const controller = new AbortController();
    const stalled = () => new Promise<never>(() => controller.abort());
    if (stage === "resolver") resolve.mockImplementationOnce(stalled);
    else complete.mockImplementationOnce(stalled);
    await expect(os.recall(request, controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(os.snapshot().citations).toHaveLength(0);
    expect(os.store.getNode(node.id)).toEqual(node);
  });

  it("shares one deadline across resolution and generation even when the provider ignores abort", async () => {
    const { os, complete } = setup();
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
    complete.mockImplementationOnce(() => new Promise(() => deadline.abort()));
    expect(await os.recall(request)).toMatchObject({
      usedModel: false,
      brief: expect.stringContaining("option A"),
    });
    expect(timeout).toHaveBeenCalledExactlyOnceWith(12_000);
    expect(os.snapshot().citations).toHaveLength(1);
  });

  it("discards an obsolete handoff and does not resend a changed selection", async () => {
    const { os, complete } = setup();
    os.createPaperPlane({ goal: "Old delivery plan" });
    complete.mockImplementationOnce(async () => {
      os.createPaperPlane({ goal: "New delivery plan" });
      return answer;
    });
    const result = await os.recall(request);
    expect(result.usedModel).toBe(false);
    expect(result.brief).toContain("New delivery plan");
    expect(result.brief).not.toContain("Old delivery plan");
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("drops a link invalidated by a member outside the ranked node limit", async () => {
    const { os, node, resolve, candidates, complete } = setup();
    const members = Array.from(
      { length: 6 },
      (_, index) =>
        os.store.upsertNode({
          title: `Region ${index}`,
          content: "Delivery region",
          kind: "entity",
        }).node.id,
    );
    os.createHyperedge({
      memberNodeIds: [node.id, ...members],
      relation: "regions",
      summary: "Old region list",
    });
    resolve.mockImplementationOnce(async () => {
      os.patchNode(members[5]!, { status: "archived" });
      return candidates;
    });
    const result = await os.recall({ ...request, limit: 1 });
    expect(result.hyperedges).toHaveLength(0);
    expect(result.brief).not.toContain("Old region list");
    expect(complete).not.toHaveBeenCalled();
  });

  it("rolls back reinforcement when citation storage fails", async () => {
    const { os, node } = setup();
    vi.spyOn(os.lifecycle, "recordCitation").mockImplementationOnce(() => {
      throw new Error("audit unavailable");
    });
    await expect(os.recall({ query: request.query })).rejects.toThrow("audit unavailable");
    expect(os.store.getNode(node.id)).toEqual(node);
  });
});
