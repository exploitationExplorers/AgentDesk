import { AppError, ErrorCode } from "@agentdesk/shared";
import { z } from "zod";
import { readOrderCatalog } from "./team-order-catalog";
import type { TeamOrderMutation } from "./team-order-connector";
import {
  CatalogPageResponse,
  OrderReceiptResponse,
  BrandRankReceipt,
  orderDigest,
  readOrderConnectorJson,
  type OrderConnectorConfigData,
  type TeamOrderReceipt,
} from "./team-order-connector-config";

const key = z.string().regex(/^[0-9a-f]{64}$/);
const nativeReceipt = BrandRankReceipt.extend({
  expectedOrderValue: z.int(),
  restoresOperationId: key.nullish(),
  snapshot: z.object({ revision: key, value: z.string().regex(/^-?\d+$/) }),
});
const envelope = z.object({ code: z.literal(0), data: z.unknown() });

export class TeamOrderApi {
  private readonly native: boolean;
  private readonly headers: Record<string, string>;
  private readonly base: URL;
  constructor(
    private readonly config: OrderConnectorConfigData,
    endpoint: URL,
    private readonly fetcher: typeof fetch,
  ) {
    this.native = config.strikeCrew === "native";
    this.base = this.native ? new URL("api/admin/product/brand/agent-order/", endpoint) : endpoint;
    this.headers = { Authorization: `Bearer ${config.token}` };
    if (this.native)
      this.headers["X-AgentDesk-Scope"] = orderDigest(
        config.roomId,
        config.environment,
        config.datasetId,
      );
  }

  private source(m: TeamOrderMutation) {
    return this.native && m.restoresOperationId
      ? orderDigest(m.roomId, m.environment, m.restoresOperationId)
      : undefined;
  }

  async write(m: TeamOrderMutation) {
    const id = orderDigest(m.roomId, m.environment, m.operationId);
    const response = await this.fetcher(new URL(`records/${m.targetId}/order`, this.base), {
      method: "PUT",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: { ...this.headers, "Content-Type": "application/json", "Idempotency-Key": id },
      body: JSON.stringify({
        operationId: id,
        expectedRevision: m.expectedRevision,
        expectedOrderValue: m.expectedBeforeValue,
        orderValue: m.afterValue,
        restoresOperationId: this.source(m),
      }),
    });
    // A response or transport error alone cannot settle a write.
    await response.body?.cancel();
  }

  async receipt(m: TeamOrderMutation): Promise<TeamOrderReceipt | undefined> {
    const id = orderDigest(m.roomId, m.environment, m.operationId);
    const path = "operations/" + id;
    const native = this.native ? await this.getJson(path, nativeReceipt, true) : undefined;
    const receipt = this.native
      ? native
      : await this.getJson(
          path,
          this.config.brandRank ? BrandRankReceipt : OrderReceiptResponse,
          true,
        );
    if (!receipt) return undefined;
    if (
      receipt.id !== id ||
      receipt.recordId !== m.targetId ||
      receipt.expectedRevision !== m.expectedRevision ||
      receipt.requestedValue !== m.afterValue ||
      (native &&
        (native.expectedOrderValue !== m.expectedBeforeValue ||
          (native.restoresOperationId ?? undefined) !== this.source(m)))
    ) {
      throw new AppError(ErrorCode.IntegrationFailed, "排序连接器回执与已批准操作不一致");
    }
    return receipt;
  }

  async readCatalog() {
    const rows = await readOrderCatalog(
      this.config.pageSize,
      !!this.config.brandRank,
      async (path) => {
        const page = await this.getJson(path, CatalogPageResponse, false);
        if (this.native && page?.pageSize !== this.config.pageSize)
          throw new AppError(ErrorCode.Conflict, "TEAM_RANK_STALE");
        return page;
      },
    );
    if (
      this.native &&
      (!key.safeParse(rows[0]?.revision).success ||
        rows.some(
          (r, i) =>
            r.revision !== rows[0]?.revision || (i > 0 && r.orderValue <= rows[i - 1]!.orderValue),
        ))
    )
      throw new AppError(ErrorCode.Conflict, "TEAM_RANK_STALE");
    return rows;
  }

  private async getJson<T>(
    path: string,
    schema: z.ZodType<T>,
    allowNotFound: boolean,
  ): Promise<T | undefined> {
    try {
      const response = await this.fetcher(new URL(path, this.base), {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(8000),
        headers: this.headers,
      });
      if (allowNotFound && response.status === 404) {
        await response.body?.cancel();
        return undefined;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error("Unexpected order connector status");
      }
      const json = await readOrderConnectorJson(response);
      return schema.parse(this.native ? envelope.parse(json).data : json);
    } catch {
      throw new AppError(ErrorCode.IntegrationFailed, "排序连接器暂无法返回有效结果");
    }
  }
}
