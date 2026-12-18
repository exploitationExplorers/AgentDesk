import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import {
  AppError,
  ErrorCode,
  summarizeOpenApiDocument,
  TeamOpenApiFetchInput,
  TeamOpenApiFetchResult,
} from "@agentdesk/shared";

const FETCH_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const MAX_CANDIDATES = 6;

export interface OpenApiFetchDeps {
  send?: typeof fetch;
  resolveHost?: (hostname: string) => Promise<Array<{ address: string }>>;
}

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((segment) => Number(segment));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === undefined || b === undefined) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

export function isBlockedIpAddress(raw: string): boolean {
  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  const version = isIP(normalized);
  if (version === 4) return isBlockedIpv4(normalized);
  if (version === 6) {
    if (normalized === "::" || normalized === "::1") return true;
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true;
    if (normalized.startsWith("fe8") || normalized.startsWith("fe9")) return true;
    if (normalized.startsWith("fea") || normalized.startsWith("feb")) return true;
    if (normalized.startsWith("ff")) return true;
    if (normalized.startsWith("::ffff:")) {
      const mapped = normalized.slice("::ffff:".length);
      return isIP(mapped) === 4 ? isBlockedIpv4(mapped) : true;
    }
    return false;
  }
  return true;
}

async function assertSafePublicHttpsUrl(
  rawUrl: string,
  resolveHost: (hostname: string) => Promise<Array<{ address: string }>>,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_URL_INVALID");
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_HTTPS_REQUIRED");
  }
  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_HOST_BLOCKED");
  }
  const bareHost = host.replace(/^\[|\]$/g, "");
  if (isIP(bareHost)) {
    if (isBlockedIpAddress(bareHost)) {
      throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_HOST_BLOCKED");
    }
    return parsed;
  }
  let resolved: Array<{ address: string }>;
  try {
    resolved = await resolveHost(bareHost);
  } catch {
    throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_UNREACHABLE");
  }
  if (resolved.length === 0 || resolved.some((item) => isBlockedIpAddress(item.address))) {
    throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_HOST_BLOCKED");
  }
  return parsed;
}

async function fetchBoundedText(
  url: URL,
  send: typeof fetch,
  accept: string,
): Promise<{ ok: boolean; contentType: string; text: string }> {
  let response: Response;
  try {
    response = await send(url.toString(), {
      method: "GET",
      headers: { Accept: accept },
      redirect: "error",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_UNREACHABLE");
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (!response.ok) return { ok: false, contentType, text: "" };
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_TOO_LARGE");
  }
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > MAX_BODY_BYTES) {
    throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_TOO_LARGE");
  }
  return { ok: true, contentType, text: new TextDecoder("utf-8").decode(buffer) };
}

function trySummarizeJson(text: string, resolvedUrl: string): TeamOpenApiFetchResult | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    const summary = summarizeOpenApiDocument(parsed);
    if (!summary) return undefined;
    return TeamOpenApiFetchResult.parse({ resolvedUrl, ...summary });
  } catch {
    return undefined;
  }
}

function collectSameOriginMatches(text: string, base: URL, pattern: RegExp): string[] {
  const results: string[] = [];
  for (const match of text.matchAll(pattern)) {
    const raw = match[1]?.trim();
    if (!raw || raw.startsWith("data:") || raw.startsWith("javascript:")) continue;
    try {
      const candidate = new URL(raw, base);
      if (candidate.origin === base.origin && candidate.protocol === "https:") {
        results.push(candidate.toString());
      }
    } catch {
      // Ignore malformed relative links inside Swagger UI assets.
    }
  }
  return results;
}

async function discoverSwaggerCandidates(
  html: string,
  base: URL,
  send: typeof fetch,
  resolveHost: (hostname: string) => Promise<Array<{ address: string }>>,
): Promise<string[]> {
  const candidates = new Set<string>();
  const urlPattern = /["']?(?:url|swaggerUrl|specUrl)["']?\s*:\s*["']([^"']+\.json[^"']*)["']/gi;
  for (const found of collectSameOriginMatches(html, base, urlPattern)) {
    candidates.add(found);
  }
  const initScripts = collectSameOriginMatches(
    html,
    base,
    /<script[^>]+src=["']([^"']*swagger-initializer[^"']*\.js[^"']*)["']/gi,
  );
  for (const scriptUrl of initScripts.slice(0, 2)) {
    try {
      const safeScript = await assertSafePublicHttpsUrl(scriptUrl, resolveHost);
      const scriptRes = await fetchBoundedText(safeScript, send, "application/javascript, */*");
      if (scriptRes.ok) {
        for (const found of collectSameOriginMatches(scriptRes.text, safeScript, urlPattern)) {
          candidates.add(found);
        }
      }
    } catch {
      // Ignore optional initializer discovery errors and fall back to standard spec paths.
    }
  }
  for (const fallback of [
    "v1/swagger.json",
    "swagger.json",
    "/swagger/v1/swagger.json",
    "/v3/api-docs",
    "/openapi.json",
  ]) {
    const resolved = new URL(fallback, base);
    if (resolved.origin === base.origin) candidates.add(resolved.toString());
  }
  return [...candidates].slice(0, MAX_CANDIDATES);
}

/**
 * Fetches an external HTTPS OpenAPI/Swagger spec (or discovers it from a Swagger UI page)
 * under strict SSRF guards and summarizes it into read-only business documentation.
 */
export async function fetchTeamOpenApiSummary(
  rawInput: unknown,
  deps: OpenApiFetchDeps = {},
): Promise<TeamOpenApiFetchResult> {
  const { url } = TeamOpenApiFetchInput.parse(rawInput);
  const send = deps.send ?? fetch;
  const resolveHost =
    deps.resolveHost ?? ((hostname: string) => lookup(hostname, { all: true, verbatim: true }));

  const target = await assertSafePublicHttpsUrl(url, resolveHost);
  const first = await fetchBoundedText(target, send, "application/json, text/html;q=0.9");
  if (!first.ok) {
    throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_UNREACHABLE");
  }
  const direct = trySummarizeJson(first.text, target.toString());
  if (direct) return direct;

  if (!first.contentType.includes("html") && !/<html|swagger/i.test(first.text.slice(0, 1024))) {
    throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_INVALID_SPEC");
  }
  const candidates = await discoverSwaggerCandidates(first.text, target, send, resolveHost);
  for (const candidateUrl of candidates) {
    try {
      const safeCandidate = await assertSafePublicHttpsUrl(candidateUrl, resolveHost);
      const specRes = await fetchBoundedText(safeCandidate, send, "application/json");
      if (!specRes.ok) continue;
      const summary = trySummarizeJson(specRes.text, safeCandidate.toString());
      if (summary) return summary;
    } catch {
      // Try next discovered candidate on the same origin.
    }
  }
  throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_INVALID_SPEC");
}
