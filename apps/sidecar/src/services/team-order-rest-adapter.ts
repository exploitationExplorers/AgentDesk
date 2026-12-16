import { AppError, ErrorCode, type TeamOrderRecordCandidate } from "@agentdesk/shared";
import {
  MAX_CATALOG_PAGES,
  orderDigest,
  readOrderConnectorJson,
  type OrderConnectorConfigData,
  type RestCatalogConfigData,
  type TeamOrderReceipt,
} from "./team-order-connector-config";
import type { TeamOrderMutation } from "./team-order-connector";

interface RawCatalogEntry {
  candidate: TeamOrderRecordCandidate;
  raw: Record<string, unknown>;
}

const TOKEN_TTL_MS = 10 * 60 * 1000;

function readDotPath(root: unknown, path: string): unknown {
  let current: unknown = root;
  for (const segment of path.split(".")) {
    if (typeof current !== "object" || current === null || Array.isArray(current)) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function canonicalPayload(
  raw: Record<string, unknown>,
  updateFields: readonly string[] | undefined,
): Record<string, unknown> {
  if (!updateFields) return { ...raw };
  const picked: Record<string, unknown> = {};
  for (const field of updateFields) {
    if (field in raw) picked[field] = raw[field];
  }
  return picked;
}

function computeContentRevision(
  raw: Record<string, unknown>,
  updateFields: readonly string[] | undefined,
  orderField: string,
): string {
  const payload = canonicalPayload(raw, updateFields);
  if (!(orderField in payload) && orderField in raw) payload[orderField] = raw[orderField];
  const sortedKeys = Object.keys(payload).sort();
  const normalized: Record<string, unknown> = {};
  for (const key of sortedKeys) normalized[key] = payload[key];
  return `hash-${orderDigest(JSON.stringify(normalized)).slice(0, 24)}`;
}

function nonTargetFieldsEqual(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  orderField: string,
): boolean {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    if (key === orderField) continue;
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) return false;
  }
  return true;
}

/**
 * Generic REST catalog adapter for real-world admin APIs configured via host-private JSON.
 * Performs pre-write content-hash optimistic locking, single-field mutation with non-target
 * field preservation, and post-write readback verification without hardcoding any domain.
 */
export class RestCatalogAdapter {
  private cachedToken?: { value: string; expiresAt: number };
  private readonly receipts = new Map<string, TeamOrderReceipt>();

  constructor(
    private readonly endpoint: URL,
    private readonly config: OrderConnectorConfigData,
    private readonly rest: RestCatalogConfigData,
    private readonly fetcher: typeof fetch,
  ) {}

  async readCatalog(): Promise<TeamOrderRecordCandidate[]> {
    const entries = await this.readCatalogEntries();
    return entries.map((entry) => entry.candidate);
  }

  async write(mutation: TeamOrderMutation): Promise<void> {
    const opId = orderDigest(mutation.roomId, mutation.environment, mutation.operationId);
    if (this.receipts.has(opId)) return;

    const beforeEntries = await this.readCatalogEntries();
    const live = beforeEntries.find((entry) => entry.candidate.id === mutation.targetId);
    if (!live) throw new AppError(ErrorCode.NotFound, "目标记录在实时目录中不存在");

    // Pre-write optimistic lock check: refuse to overwrite if any field changed since preview.
    if (live.candidate.revision !== mutation.expectedRevision) {
      this.receipts.set(opId, {
        outcome: "conflict",
        id: opId,
        recordId: mutation.targetId,
        expectedRevision: mutation.expectedRevision,
        requestedValue: mutation.afterValue,
        snapshot: {
          value: String(live.candidate.orderValue),
          revision: live.candidate.revision,
        },
        nonTargetFieldsPreserved: true,
      });
      return;
    }

    const beforeEditable = canonicalPayload(live.raw, this.rest.updateFields);
    const nextPayload = { ...beforeEditable, [this.config.orderField]: mutation.afterValue };
    const token = await this.bearerToken();
    const updatePath = this.rest.updatePathTemplate
      .replace("{id}", encodeURIComponent(mutation.targetId))
      .replace(/^\//, "");
    const response = await this.fetcher(new URL(updatePath, this.endpoint), {
      method: this.rest.updateMethod,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(nextPayload),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new AppError(ErrorCode.IntegrationFailed, "上游目录写入返回非成功状态");
    }
    const body = await readOrderConnectorJson(response);
    this.assertEnvelopeOk(body);

    const afterEntries = await this.readCatalogEntries();
    const updated = afterEntries.find((entry) => entry.candidate.id === mutation.targetId);
    if (!updated)
      throw new AppError(ErrorCode.IntegrationFailed, "写入后未能在实时目录找到目标记录");
    const afterEditable = canonicalPayload(updated.raw, this.rest.updateFields);
    const preserved = nonTargetFieldsEqual(beforeEditable, afterEditable, this.config.orderField);

    this.receipts.set(opId, {
      outcome: "applied",
      id: opId,
      recordId: mutation.targetId,
      expectedRevision: mutation.expectedRevision,
      requestedValue: mutation.afterValue,
      snapshot: {
        value: String(updated.candidate.orderValue),
        revision: updated.candidate.revision,
      },
      nonTargetFieldsPreserved: preserved,
    });
  }

  receipt(mutation: TeamOrderMutation): TeamOrderReceipt | undefined {
    const opId = orderDigest(mutation.roomId, mutation.environment, mutation.operationId);
    return this.receipts.get(opId);
  }

  private async readCatalogEntries(): Promise<RawCatalogEntry[]> {
    const token = await this.bearerToken();
    const collected: RawCatalogEntry[] = [];
    const seenIds = new Set<string>();
    let totalCount = 0;

    for (let page = 1; page <= MAX_CATALOG_PAGES; page++) {
      const query = new URLSearchParams({
        [this.rest.pageParam]: String(page),
        [this.rest.pageSizeParam]: String(this.config.pageSize),
      });
      const listPath = this.rest.listPath.replace(/^\//, "");
      const response = await this.fetcher(new URL(`${listPath}?${query}`, this.endpoint), {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new AppError(ErrorCode.IntegrationFailed, "上游目录查询返回非成功状态");
      }
      const json = await readOrderConnectorJson(response);
      this.assertEnvelopeOk(json);
      const rawItems = readDotPath(json, this.rest.itemsPath);
      const rawTotal = readDotPath(json, this.rest.totalPath);
      if (!Array.isArray(rawItems)) {
        throw new AppError(ErrorCode.IntegrationFailed, "上游目录响应缺少列表字段");
      }
      if (typeof rawTotal === "number" && Number.isFinite(rawTotal)) {
        totalCount = Math.max(totalCount, Math.trunc(rawTotal));
      }
      for (const item of rawItems) {
        if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
        const record = item as Record<string, unknown>;
        const id = String(record[this.rest.idField] ?? "").trim();
        const name = String(record[this.rest.nameField] ?? "").trim();
        const orderVal = Number(record[this.config.orderField]);
        if (!id || !name || !Number.isInteger(orderVal) || seenIds.has(id)) continue;
        seenIds.add(id);
        collected.push({
          raw: record,
          candidate: {
            id,
            name,
            orderValue: orderVal,
            position: collected.length + 1,
            totalCount: Math.max(totalCount, collected.length + 1),
            page,
            revision: computeContentRevision(
              record,
              this.rest.updateFields,
              this.config.orderField,
            ),
          },
        });
      }
      if (rawItems.length === 0 || (totalCount > 0 && collected.length >= totalCount)) break;
    }

    const finalTotal = Math.max(totalCount, collected.length);
    return collected.map((entry, index) => ({
      ...entry,
      candidate: { ...entry.candidate, position: index + 1, totalCount: finalTotal },
    }));
  }

  private async bearerToken(): Promise<string> {
    if (!this.rest.auth) return this.config.token;
    if (this.cachedToken && Date.now() < this.cachedToken.expiresAt) return this.cachedToken.value;
    const { loginPath, username, password, usernameField, passwordField, tokenPath } =
      this.rest.auth;
    const response = await this.fetcher(new URL(loginPath.replace(/^\//, ""), this.endpoint), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [usernameField]: username, [passwordField]: password }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new AppError(ErrorCode.Unauthorized, "环境连接器宿主认证失败");
    }
    const json = await readOrderConnectorJson(response);
    this.assertEnvelopeOk(json);
    const token = readDotPath(json, tokenPath);
    if (typeof token !== "string" || !token.trim()) {
      throw new AppError(ErrorCode.IntegrationFailed, "环境连接器未能解析访问令牌");
    }
    this.cachedToken = { value: token.trim(), expiresAt: Date.now() + TOKEN_TTL_MS };
    return this.cachedToken.value;
  }

  private assertEnvelopeOk(json: unknown) {
    if (this.rest.codeField === undefined || this.rest.okCode === undefined) return;
    const code = readDotPath(json, this.rest.codeField);
    if (code !== this.rest.okCode) {
      throw new AppError(ErrorCode.IntegrationFailed, "上游业务接口返回非成功状态码");
    }
  }
}
