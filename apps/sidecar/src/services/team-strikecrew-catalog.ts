import {
  AppError,
  ErrorCode,
  TeamOrderRecordId,
  type TeamOrderRecordCandidate,
} from "@agentdesk/shared";
import { z } from "zod";
import type { TeamOrderMutation } from "./team-order-connector";
import {
  MAX_CATALOG_PAGES,
  orderDigest,
  readOrderConnectorJson,
  type OrderConnectorConfigData,
  type TeamOrderReceipt,
} from "./team-order-connector-config";

const brand = z.object({
  id: TeamOrderRecordId,
  category: z.literal("cue"),
  parentBrandId: z.null(),
  name: z.string().min(1).max(200),
  description: z.string().nullable(),
  status: z.literal("normal"),
  sortOrder: z.int(),
  updatedAt: z.string().min(1).max(80),
});
type Brand = z.infer<typeof brand>;
const listing = z.object({
  items: brand.array().max(100),
  total: z.int().nonnegative(),
  pageIndex: z.int().positive(),
  pageSize: z.int().positive(),
});
const envelope = z.object({ code: z.literal(0), data: z.unknown() });
const prefix = "https://testapi.strikecrew.cn/api/admin/product/brand/";
const stale = (): never => {
  throw new AppError(ErrorCode.Conflict, "TEAM_RANK_STALE");
};
function fields(r: Brand) {
  return {
    id: r.id,
    category: r.category,
    parentBrandId: r.parentBrandId,
    name: r.name,
    description: r.description,
  };
}
function revision(r: Brand) {
  return orderDigest(JSON.stringify(fields(r)), String(r.sortOrder), r.updatedAt);
}

// The admin API offers no conditional update or durable operation receipt. Only two
// explicitly bound acceptance records may use the separate test workflow.
export class StrikeCrewCatalog {
  private readonly attempts = new Map<string, TeamOrderReceipt | undefined>();
  private busy = false;
  constructor(
    private readonly config: OrderConnectorConfigData,
    private readonly fetcher: typeof fetch,
  ) {}
  private async request(path: string, body?: string, signal?: AbortSignal) {
    try {
      const response = await this.fetcher(prefix + path, {
        method: body ? "POST" : "GET",
        redirect: "error",
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(10000)])
          : AbortSignal.timeout(10000),
        headers: {
          Authorization: "Bearer " + this.config.token,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body,
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error();
      }
      return envelope.parse(await readOrderConnectorJson(response)).data;
    } catch {
      throw new AppError(ErrorCode.IntegrationFailed, "TEAM_RANK_UNAVAILABLE");
    }
  }
  private async load(recheck?: () => Promise<void>, signal?: AbortSignal) {
    if (!this.config.enabled) throw new AppError(ErrorCode.Forbidden, "TEAM_RANK_DISABLED");
    const rows: Brand[] = [];
    const pageSize = this.config.pageSize;
    let total: number | undefined;
    for (let page = 1; page <= MAX_CATALOG_PAGES; page++) {
      const query = new URLSearchParams({
        Category: "cue",
        ParentBrandId: "root",
        Status: "normal",
        PageIndex: String(page),
        PageSize: String(pageSize),
      });
      if (page > 1 && recheck) await recheck();
      const result = listing.safeParse(await this.request("list?" + query, undefined, signal));
      if (!result.success) return stale();
      const data = result.data;
      total ??= data.total;
      if (
        data.pageIndex !== page ||
        data.pageSize !== pageSize ||
        data.total !== total ||
        data.items.length !== Math.min(pageSize, total - rows.length)
      )
        return stale();
      rows.push(...data.items);
      if (rows.length === total) break;
    }
    if (
      !rows.length ||
      total !== rows.length ||
      new Set(rows.map((r) => r.id)).size !== total ||
      rows.some((r, i) => i > 0 && rows[i - 1]!.sortOrder >= r.sortOrder)
    )
      return stale();
    if (this.config.strikeCrew === "trial") {
      const pair = rows.filter((r) => this.config.allowedRecordIds?.includes(r.id));
      if (
        pair.length !== 2 ||
        !["A", "B"].every((letter) =>
          pair.some(
            (r) =>
              r.name === "AgentDesk-P46-" + letter && r.description === "AgentDesk P4-6 test only",
          ),
        )
      )
        return stale();
    }
    const records: TeamOrderRecordCandidate[] = rows.map((r, i) => ({
      id: r.id,
      name: r.name,
      orderValue: r.sortOrder,
      position: i + 1,
      totalCount: rows.length,
      page: Math.floor(i / pageSize) + 1,
      revision: revision(r),
    }));
    return { rows, records };
  }
  async readCatalog(recheck?: () => Promise<void>, signal?: AbortSignal) {
    return (await this.load(recheck, signal)).records;
  }
  checkTrial(m: TeamOrderMutation) {
    if (
      this.config.strikeCrew !== "trial" ||
      !this.config.enabled ||
      !this.config.writable ||
      this.config.environment !== "test" ||
      m.environment !== "test" ||
      m.roomId !== this.config.roomId ||
      !m.rankSnapshot ||
      !this.config.allowedRecordIds?.includes(m.targetId) ||
      !Number.isSafeInteger(m.afterValue) ||
      m.afterValue < 0 ||
      m.afterValue > 2147483647
    )
      throw new AppError(ErrorCode.Forbidden, "TEAM_RANK_DISABLED");
  }
  receipt(m: TeamOrderMutation) {
    this.checkTrial(m);
    return this.attempts.get(m.operationId);
  }
  async write(m: TeamOrderMutation, authorize?: () => Promise<void>) {
    this.checkTrial(m);
    if (!authorize || this.busy || this.attempts.has(m.operationId)) return stale();
    this.busy = true;
    try {
      const { rows, records } = await this.load();
      const target = rows.find((r) => r.id === m.targetId);
      if (
        !target ||
        target.sortOrder !== m.expectedBeforeValue ||
        revision(target) !== m.expectedRevision ||
        rows.some((r) => r.sortOrder === m.afterValue) ||
        orderDigest(m.binding, JSON.stringify(records)) !== m.rankSnapshot
      )
        return stale();
      const payload = { ...fields(target), sortOrder: m.afterValue };
      await authorize();
      this.attempts.set(m.operationId, undefined);
      const updated = brand.safeParse(await this.request("update", JSON.stringify(payload)));
      if (
        !updated.success ||
        JSON.stringify(fields(updated.data)) !== JSON.stringify(fields(target)) ||
        updated.data.sortOrder !== m.afterValue
      )
        return;
      const after = await this.load();
      const revisions = new Map(after.rows.map((r) => [r.id, revision(r)]));
      const unchanged = rows.every(
        (r) => r.id === m.targetId || revisions.get(r.id) === revision(r),
      );
      const current = after.rows.find((r) => r.id === m.targetId);
      if (
        !current ||
        current.sortOrder !== m.afterValue ||
        JSON.stringify(fields(current)) !== JSON.stringify(fields(target)) ||
        after.rows.length !== rows.length ||
        !unchanged
      )
        return;
      this.attempts.set(m.operationId, {
        id: orderDigest(m.roomId, m.environment, m.operationId),
        outcome: "applied",
        recordId: m.targetId,
        expectedRevision: m.expectedRevision,
        requestedValue: m.afterValue,
        snapshot: { revision: revision(current), value: String(current.sortOrder) },
        nonTargetFieldsPreserved: true,
      });
    } finally {
      this.busy = false;
    }
  }
}
