import { randomUUID } from "node:crypto";
import { renameSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type ServerOptions } from "node:https";
import { json } from "node:stream/consumers";
import { TeamImageValue } from "@agentdesk/shared";
import { z } from "zod";
import type { TeamImageReceipt } from "../../src/services/team-image-connector";

const Mutation = z.strictObject({
  operationId: z.string().regex(/^[a-f0-9]{64}$/),
  expectedRevision: z.string().min(1),
  value: TeamImageValue,
});

export function createImageOperationsFixture(
  tls: ServerOptions,
  token: string,
  ledgerPath: string,
) {
  const ledger = {
    records: [
      { id: "product-a", name: "样例商品", snapshot: { value: "", revision: "initial-a" } },
      {
        id: "product-b",
        name: "样例商品",
        snapshot: { value: "https://images.example.com/unchanged.webp", revision: "initial-b" },
      },
    ],
    writeAttempts: [] as string[],
    receipts: [] as TeamImageReceipt[],
    receiptReads: [] as Array<{ id: string; available: boolean }>,
  };
  const persist = () => {
    const temporary = `${ledgerPath}.next`;
    writeFileSync(temporary, JSON.stringify(ledger), { mode: 0o600 });
    renameSync(temporary, ledgerPath);
  };
  persist();

  async function respond(request: IncomingMessage, response: ServerResponse) {
    const end = (status: number, body?: unknown) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(body === undefined ? undefined : JSON.stringify(body));
    };
    if (request.headers.authorization !== `Bearer ${token}`) return end(401);
    const { pathname, searchParams } = new URL(request.url ?? "/", "https://127.0.0.1");
    if (request.method === "GET" && pathname === "/records") {
      const name = searchParams.get("name")?.normalize("NFKC").toLowerCase();
      const items = name
        ? ledger.records.filter((record) => record.name.toLowerCase().includes(name))
        : [];
      return end(200, { items });
    }
    const receiptId = /^\/operations\/([a-f0-9]{64})$/.exec(pathname)?.[1];
    if (request.method === "GET" && receiptId) {
      const receipt = ledger.receipts.find((item) => item.id === receiptId);
      // Hide the first receipt once, after the conditional update has been persisted.
      const available = Boolean(receipt) && ledger.receiptReads.length > 0;
      ledger.receiptReads.push({ id: receiptId, available });
      persist();
      return available ? end(200, receipt) : end(404);
    }
    const recordId = /^\/records\/([^/]+)(?:\/image)?$/.exec(pathname)?.[1];
    const record = ledger.records.find((item) => item.id === recordId);
    if (!record) return end(404);
    if (request.method === "GET" && pathname === `/records/${record.id}`) return end(200, record);
    if (request.method !== "PUT" || pathname !== `/records/${record.id}/image`) return end(404);

    const mutation = Mutation.safeParse(await json(request));
    if (!mutation.success || request.headers["idempotency-key"] !== mutation.data.operationId)
      return end(400);
    const { operationId, expectedRevision, value } = mutation.data;
    ledger.writeAttempts.push(operationId);
    const existing = ledger.receipts.find((item) => item.id === operationId);
    if (existing) {
      persist();
      const same =
        existing.recordId === record.id &&
        existing.expectedRevision === expectedRevision &&
        existing.requestedValue === value;
      return end(same && existing.outcome === "applied" ? 204 : 409);
    }
    const outcome = record.snapshot.revision === expectedRevision ? "applied" : "conflict";
    if (outcome === "applied") record.snapshot = { value, revision: randomUUID() };
    ledger.receipts.push({
      id: operationId,
      outcome,
      recordId: record.id,
      expectedRevision,
      requestedValue: value,
      snapshot: record.snapshot,
    });
    persist();
    return end(outcome === "applied" ? 204 : 409);
  }

  return createServer(tls, (request, response) => {
    void respond(request, response).catch(() => {
      response.writeHead(500).end();
    });
  });
}
