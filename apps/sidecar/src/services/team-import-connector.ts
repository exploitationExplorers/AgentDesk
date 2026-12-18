import { readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  TeamImportRowError,
  type TeamImportFailureReason,
  type TeamImportMode,
} from "@agentdesk/shared";
import { ImportLayout } from "./team-import-archive";
import { submitInBrowser } from "./team-import-browser";

export const DEFAULT_IMPORT_TIMEOUT_MS = 120_000;

const secureUrl = z.url({ protocol: /^https$/ }).refine((value) => {
  const url = new URL(value);
  return !url.username && !url.password && !url.search;
});
const selector = z.string().trim().min(1).max(256);
const config = z.strictObject({
  roomId: z.uuid(),
  environment: z.literal("test"),
  layout: ImportLayout,
  endpoint: secureUrl.refine((value) => !new URL(value).hash && !value.endsWith("/")),
  token: z.string().trim().min(1).max(4096),
  timeoutMs: z.number().int().min(5000).max(180_000).optional(),
  browser: z
    .strictObject({
      page: secureUrl,
      region: selector,
      input: selector,
      mask: selector.array().max(20),
      storageFile: z.string().min(1).optional(),
    })
    .optional(),
});
export type ImportConfig = z.infer<typeof config>;
const rawRowError = z
  .object({
    row: z.number().int().positive().optional(),
    rowNumber: z.number().int().positive().optional(),
    column: z.string().trim().min(1).max(120).optional(),
    field: z.string().trim().min(1).max(120).optional(),
    cell: z.string().trim().min(1).max(32).optional(),
    message: z.string().trim().min(1).max(300).optional(),
    reason: z.string().trim().min(1).max(300).optional(),
  })
  .transform((item) => {
    const message = item.message ?? item.reason;
    if (!message) return undefined;
    return TeamImportRowError.parse({
      row: item.row ?? item.rowNumber,
      column: item.column ?? item.field,
      cell: item.cell,
      message,
    });
  });
const batch = z
  .object({
    id: z
      .union([z.string().regex(/^[\w-]{1,128}$/), z.number().int().safe().positive()])
      .transform(String),
    state: z.enum(["validating", "needs_attention", "ready", "failed", "expired"]),
    total: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    errors: z.array(rawRowError).max(100).optional(),
    rowErrors: z.array(rawRowError).max(100).optional(),
  })
  .transform(({ errors, rowErrors, ...rest }) => {
    const combined = (rowErrors ?? errors ?? []).filter((item): item is TeamImportRowError =>
      Boolean(item),
    );
    return { ...rest, ...(combined.length ? { rowErrors: combined } : {}) };
  });
export type ImportBatch = z.infer<typeof batch>;
export type ImportCommitHeaders = { attemptEpoch: number; idempotencyKey: string };
export type ImportConnector = {
  layout: ImportConfig["layout"];
  binding: string;
  mode: TeamImportMode;
  targetHost: string;
  timeoutMs: number;
  upload: (
    copy: Buffer,
    frame: (image: Buffer) => void,
    authorize: () => Promise<ImportCommitHeaders | void>,
    beforeSelection: () => Promise<void>,
  ) => Promise<ImportBatch>;
  read: (id: string) => Promise<ImportBatch>;
  readByKey?: (idempotencyKey: string) => Promise<ImportBatch | undefined>;
};
export function classifyImportFailure(error: unknown): TeamImportFailureReason {
  const message = error instanceof Error ? error.message : "";
  if (message === "TEAM_IMPORT_AUTH") return "browser_auth_expired";
  if (message === "TEAM_IMPORT_REGION") return "region_missing";
  if (message === "TEAM_IMPORT_NO_UPLOAD") return "upload_missing";
  if (message === "TEAM_IMPORT_RESPONSE" || message === "TEAM_IMPORT_MISMATCH")
    return "response_invalid";
  if (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError" || /timeout/i.test(message))
  )
    return "upload_timeout";
  return "connector_unreachable";
}
function privateFile(path: string) {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > 262144 || (process.platform !== "win32" && stat.mode & 0o077))
    throw new Error("Invalid private file");
  return readFileSync(path, "utf8");
}
export function createImportConnector(
  entry: ImportConfig,
  send: typeof fetch = fetch,
): ImportConnector {
  const { layout, endpoint, browser, roomId, timeoutMs } = config.parse(entry);
  const resolvedTimeout = timeoutMs ?? DEFAULT_IMPORT_TIMEOUT_MS;
  const targetHost = new URL(endpoint).host;
  const binding = createHash("sha256")
    .update(JSON.stringify({ roomId, endpoint, layout, browser }))
    .digest("hex");
  async function request(id?: string, copy?: Buffer, commit?: ImportCommitHeaders) {
    const body = copy ? new FormData() : undefined;
    if (copy)
      body?.set(
        "file",
        new Blob([new Uint8Array(copy)], { type: "application/zip" }),
        "reviewed.zip",
      );
    const headers: Record<string, string> = { Authorization: `Bearer ${entry.token}` };
    if (copy && commit) {
      headers["Idempotency-Key"] = commit.idempotencyKey;
      headers["X-AgentDesk-Attempt-Epoch"] = String(commit.attemptEpoch);
    }
    const response = await send(id ? `${endpoint}/${id}` : endpoint, {
      method: body ? "POST" : "GET",
      headers,
      body,
      redirect: "error",
      signal: AbortSignal.timeout(resolvedTimeout),
    });
    if (!response.ok) throw new Error("TEAM_IMPORT_RESPONSE");
    const result: unknown = await response.json();
    const parsed = batch.parse(
      result && typeof result === "object" && "data" in result ? result.data : result,
    );
    if (id && id !== parsed.id) throw new Error("TEAM_IMPORT_MISMATCH");
    return parsed;
  }
  async function readByKey(idempotencyKey: string): Promise<ImportBatch | undefined> {
    const url = `${endpoint}?idempotencyKey=${encodeURIComponent(idempotencyKey)}`;
    const response = await send(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${entry.token}` },
      redirect: "error",
      signal: AbortSignal.timeout(resolvedTimeout),
    });
    if (response.status === 404 || response.status === 405 || response.status === 501) {
      return undefined;
    }
    if (!response.ok) throw new Error("TEAM_IMPORT_RESPONSE");
    const result: unknown = await response.json();
    const payload = result && typeof result === "object" && "data" in result ? result.data : result;
    if (!payload) return undefined;
    return batch.parse(payload);
  }
  return {
    layout,
    binding,
    mode: browser ? "browser" : "api",
    targetHost,
    timeoutMs: resolvedTimeout,
    read: (id) => request(id),
    readByKey,
    upload: async (copy, frame, authorize, beforeSelection) => {
      const submit = async () => {
        const commit = await authorize();
        return request(undefined, copy, commit ?? undefined);
      };
      if (!browser) return submit();
      if (browser.storageFile) privateFile(browser.storageFile);
      return submitInBrowser(
        browser,
        endpoint,
        copy,
        frame,
        submit,
        beforeSelection,
        resolvedTimeout,
      );
    },
  };
}
export function loadTeamImports(file?: string) {
  if (!file) return new Map<string, ImportConnector>();
  try {
    const entries = config
      .array()
      .max(100)
      .parse(JSON.parse(privateFile(file)));
    const connectors = new Map(entries.map((item) => [item.roomId, createImportConnector(item)]));
    if (connectors.size !== entries.length) throw new Error();
    return connectors;
  } catch {
    throw new Error("Invalid private team import configuration");
  }
}
