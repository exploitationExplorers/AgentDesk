import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import {
  TeamOperationEnvironment,
  TeamOperationSnapshot,
  TeamOrderDirection,
  TeamOrderRecordId,
} from "@agentdesk/shared";
import { z } from "zod";

export const MAX_CATALOG_PAGES = 25;
export const MAX_PAGE_SIZE = 100;
export const MAX_RESPONSE_BYTES = 262_144;

export const RestCatalogConfig = z.strictObject({
  auth: z
    .strictObject({
      loginPath: z.string().min(1).max(300),
      username: z.string().min(1).max(200),
      password: z.string().min(1).max(400),
      usernameField: z.string().min(1).max(60).default("username"),
      passwordField: z.string().min(1).max(60).default("password"),
      tokenPath: z.string().min(1).max(120).default("data.accessToken"),
    })
    .optional(),
  listPath: z.string().min(1).max(300),
  pageParam: z.string().min(1).max(60).default("page"),
  pageSizeParam: z.string().min(1).max(60).default("pageSize"),
  itemsPath: z.string().min(1).max(120).default("items"),
  totalPath: z.string().min(1).max(120).default("total"),
  idField: z.string().min(1).max(60).default("id"),
  nameField: z.string().min(1).max(60).default("name"),
  updateMethod: z.enum(["PUT", "PATCH"]).default("PUT"),
  updatePathTemplate: z.string().min(1).max(300),
  updateFields: z.array(z.string().min(1).max(60)).min(1).max(40).optional(),
  codeField: z.string().min(1).max(60).optional(),
  okCode: z.number().int().optional(),
});

export type RestCatalogConfigData = z.infer<typeof RestCatalogConfig>;

export const OrderConnectorConfig = z
  .strictObject({
    roomId: z.string().uuid(),
    name: z.string().trim().min(1).max(100),
    environment: TeamOperationEnvironment,
    enabled: z.boolean().default(true),
    // Production environments fail closed unless explicitly authorized in host config.
    productionAuthorized: z.boolean().default(false),
    datasetId: z.string().uuid(),
    brandRank: z.boolean().optional(),
    endpoint: z.url({ protocol: /^https$/ }).max(2000),
    token: z
      .string()
      .min(1)
      .max(4000)
      .regex(/^[\x21-\x7e]+$/),
    direction: TeamOrderDirection.default("asc"),
    orderField: z.string().trim().min(1).max(80).default("sortOrder"),
    minOrderValue: z.number().int().default(0),
    pageSize: z.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
    writable: z.boolean().default(false),
    supportsConditionalWrite: z.boolean().optional(),
    restoreOrder: z.boolean().default(false),
    submitsFullRecord: z.boolean().default(false),
    allowedRecordIds: z.array(TeamOrderRecordId).min(1).max(500).optional(),
    rest: RestCatalogConfig.optional(),
    strikeCrew: z.enum(["preview", "trial", "native"]).optional(),
  })
  .refine(
    (c) =>
      !c.brandRank ||
      (c.environment === "test" &&
        c.orderField === "sortOrder" &&
        (!c.writable ||
          c.strikeCrew === "trial" ||
          (!c.rest && c.supportsConditionalWrite === true))),
  )
  .refine(
    (c) =>
      !c.strikeCrew ||
      (c.endpoint === "https://testapi.strikecrew.cn/" &&
        c.brandRank &&
        !c.rest &&
        c.direction === "asc" &&
        c.minOrderValue === 0 &&
        !c.productionAuthorized &&
        c.supportsConditionalWrite === (c.strikeCrew === "native") &&
        (c.strikeCrew !== "native" || !c.submitsFullRecord) &&
        (c.strikeCrew === "preview"
          ? !c.restoreOrder && !c.writable
          : c.writable &&
            c.restoreOrder &&
            c.allowedRecordIds?.length === 2 &&
            new Set(c.allowedRecordIds).size === 2)),
  )
  .transform((c) => ({ ...c, supportsConditionalWrite: c.supportsConditionalWrite ?? true }));

export type OrderConnectorConfigData = z.infer<typeof OrderConnectorConfig>;

export const OrderConnectorFile = z.union([
  OrderConnectorConfig,
  z.strictObject({ connectors: z.array(OrderConnectorConfig) }),
]);

export const CatalogPageResponse = z.object({
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  items: z
    .array(
      z.object({
        id: TeamOrderRecordId,
        name: z.string().trim().min(1).max(200),
        orderValue: z.number().int(),
        revision: z.string().min(1).max(256),
      }),
    )
    .max(MAX_PAGE_SIZE),
});

export const OrderReceiptResponse = z.object({
  outcome: z.enum(["applied", "conflict"]),
  id: z.string().regex(/^[a-f0-9]{64}$/),
  recordId: TeamOrderRecordId,
  expectedRevision: TeamOperationSnapshot.shape.revision,
  requestedValue: z.number().int(),
  snapshot: TeamOperationSnapshot,
  nonTargetFieldsPreserved: z.boolean().default(true),
});

export const BrandRankReceipt = OrderReceiptResponse.extend({
  nonTargetFieldsPreserved: z.boolean(),
});
export type TeamOrderReceipt = z.infer<typeof OrderReceiptResponse>;

export const orderDigest = (...parts: string[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");

export async function readOrderConnectorJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing connector response");
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return JSON.parse(text + decoder.decode());
      size += chunk.value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw new Error("Connector response exceeds size limit");
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export function readOrderConnectorFile(file: string): OrderConnectorConfigData[] {
  const stat = statSync(file);
  if (!stat.isFile() || stat.size > 65_536 || (process.platform !== "win32" && stat.mode & 0o077)) {
    throw new Error("Invalid order connector configuration file");
  }
  const parsed = OrderConnectorFile.parse(JSON.parse(readFileSync(file, "utf8")));
  return "connectors" in parsed ? parsed.connectors : [parsed];
}

export function buildBlockedEnvironmentResult(config: OrderConnectorConfigData) {
  if (!config.enabled) {
    return {
      kind: "blocked" as const,
      environment: config.environment,
      connectorName: config.name,
      direction: config.direction,
      reasonCode: "environment_disabled" as const,
      detail: "该环境连接器已停用，已阻止预览与执行。",
    };
  }
  if (config.environment === "production" && !config.productionAuthorized) {
    return {
      kind: "blocked" as const,
      environment: config.environment,
      connectorName: config.name,
      direction: config.direction,
      reasonCode: "production_unapproved" as const,
      detail: "正式环境需要独立配置与授权，当前已阻止访问。",
    };
  }
  return undefined;
}
