interface CatalogRow {
  id: string;
  name: string;
  orderValue: number;
  revision: string;
}

interface ControlledReceipt {
  outcome: "applied" | "conflict";
  id: string;
  recordId: string;
  expectedRevision: string;
  requestedValue: number;
  snapshot: { value: string; revision: string };
  nonTargetFieldsPreserved: boolean;
}

export function createControlledCatalog(initial: CatalogRow[], token: string) {
  const rows = initial.map((r) => ({ ...r }));
  const receipts = new Map<string, ControlledReceipt>();
  const state = {
    writeCalls: 0,
    hideReceiptOnce: false,
    failWriteNetworkOnce: false,
    corruptNonTargetFields: false,
    revSeq: 10,
  };

  const sorted = () =>
    [...rows].sort((a, b) => a.orderValue - b.orderValue || a.id.localeCompare(b.id));

  const fetcher: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    if (headers.get("authorization") !== `Bearer ${token}`) {
      return new Response("unauthorized", { status: 401 });
    }
    const url = new URL(typeof input === "string" ? input : input.toString());
    const method = (init?.method ?? "GET").toUpperCase();

    if (method === "GET" && url.pathname.endsWith("/records")) {
      const page = Number(url.searchParams.get("page") ?? "1");
      const pageSize = Number(url.searchParams.get("pageSize") ?? "10");
      const list = sorted();
      const items = list.slice((page - 1) * pageSize, page * pageSize);
      return new Response(JSON.stringify({ page, pageSize, total: list.length, items }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (method === "PUT" && url.pathname.endsWith("/order")) {
      state.writeCalls += 1;
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        operationId: string;
        expectedRevision: string;
        orderValue: number;
      };
      const segments = url.pathname.split("/");
      const recordId = segments[segments.length - 2]!;
      const existing = receipts.get(body.operationId);
      if (!existing) {
        const row = rows.find((r) => r.id === recordId);
        if (!row) return new Response("not found", { status: 404 });
        if (row.revision !== body.expectedRevision) {
          receipts.set(body.operationId, {
            outcome: "conflict",
            id: body.operationId,
            recordId,
            expectedRevision: body.expectedRevision,
            requestedValue: body.orderValue,
            snapshot: { value: String(row.orderValue), revision: row.revision },
            nonTargetFieldsPreserved: true,
          });
        } else {
          row.orderValue = body.orderValue;
          row.revision = `rev-${++state.revSeq}`;
          receipts.set(body.operationId, {
            outcome: "applied",
            id: body.operationId,
            recordId,
            expectedRevision: body.expectedRevision,
            requestedValue: body.orderValue,
            snapshot: { value: String(row.orderValue), revision: row.revision },
            nonTargetFieldsPreserved: !state.corruptNonTargetFields,
          });
        }
      }
      if (state.failWriteNetworkOnce) {
        state.failWriteNetworkOnce = false;
        throw new Error("simulated network drop after commit");
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }

    if (method === "GET" && url.pathname.includes("/operations/")) {
      const id = url.pathname.split("/").at(-1)!;
      if (state.hideReceiptOnce) {
        state.hideReceiptOnce = false;
        return new Response("temporarily unavailable", { status: 503 });
      }
      const receipt = receipts.get(id);
      if (!receipt) return new Response("not found", { status: 404 });
      return new Response(JSON.stringify(receipt), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    return new Response("not found", { status: 404 });
  };

  return { rows, receipts, state, fetcher };
}

export const seedRows = (): CatalogRow[] => [
  { id: "rec-01", name: "Alpha Item", orderValue: 0, revision: "rev-1" },
  { id: "rec-02", name: "Beta Anchor", orderValue: 10, revision: "rev-2" },
  { id: "rec-03", name: "Gamma Item", orderValue: 20, revision: "rev-3" },
  { id: "rec-shared", name: "Movable Target", orderValue: 9000, revision: "rev-4" },
];
