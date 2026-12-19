import { lookup } from "node:dns/promises";
import { get, type RequestOptions } from "node:https";
import type { IncomingMessage } from "node:http";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";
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
  const [a, b, c] = parts;
  if (a === undefined || b === undefined) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

const globalIpv6 = new BlockList();
globalIpv6.addSubnet("2000::", 3, "ipv6");
const specialIpv6 = new BlockList();
specialIpv6.addSubnet("2001::", 23, "ipv6");
specialIpv6.addSubnet("2002::", 16, "ipv6");

export function isBlockedIpAddress(raw: string): boolean {
  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  const version = isIP(normalized);
  if (version === 4) return isBlockedIpv4(normalized);
  if (version === 6) {
    return !globalIpv6.check(normalized, "ipv6") || specialIpv6.check(normalized, "ipv6");
  }
  return true;
}

interface PublicHttpsTarget {
  url: URL;
  addresses: string[];
}

async function assertSafePublicHttpsUrl(
  rawUrl: string,
  resolveHost: (hostname: string) => Promise<Array<{ address: string }>>,
): Promise<PublicHttpsTarget> {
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
    return { url: parsed, addresses: [bareHost] };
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
  return { url: parsed, addresses: resolved.map(({ address }) => address) };
}

async function requestVerifiedAddress(
  { url, addresses }: PublicHttpsTarget,
  accept: string,
  signal: AbortSignal,
): Promise<Response> {
  const options: RequestOptions = {
    agent: false,
    headers: { Accept: accept },
    signal,
    // Preserve TLS validation for the URL hostname while dialing only the checked DNS results.
    lookup: (_host, options, callback) => {
      const choices = addresses.map((address) => ({ address, family: isIP(address) }));
      if (options.all) return callback(null, choices);
      const first = choices[0]!;
      return callback(null, first.address, first.family);
    },
  };
  const incoming = await new Promise<IncomingMessage>((resolve, reject) => {
    get(url, options, resolve).once("error", reject);
  });
  const status = incoming.statusCode ?? 502;
  const headers = {
    "content-type": incoming.headers["content-type"] ?? "",
    "content-length": incoming.headers["content-length"] ?? "",
  };
  if (status < 200 || status >= 300 || status === 204 || status === 205) {
    incoming.destroy();
    return new Response(null, { status: status >= 200 ? status : 502, headers });
  }
  return new Response(Readable.toWeb(incoming) as ReadableStream<Uint8Array>, { status, headers });
}

async function fetchBoundedText(
  target: PublicHttpsTarget,
  send: typeof fetch | undefined,
  accept: string,
): Promise<{ ok: boolean; contentType: string; text: string }> {
  let response: Response;
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  try {
    response = send
      ? await send(target.url.toString(), {
          method: "GET",
          headers: { Accept: accept },
          redirect: "error",
          signal,
        })
      : await requestVerifiedAddress(target, accept, signal);
  } catch {
    throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_UNREACHABLE");
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (!response.ok) {
    await response.body?.cancel();
    return { ok: false, contentType, text: "" };
  }
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    await response.body?.cancel();
    throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_TOO_LARGE");
  }
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  if (reader) {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > MAX_BODY_BYTES) {
          await reader.cancel();
          throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_TOO_LARGE");
        }
        chunks.push(value);
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_UNREACHABLE");
    } finally {
      reader.releaseLock();
    }
  }
  return { ok: true, contentType, text: Buffer.concat(chunks, received).toString("utf8") };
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
  send: typeof fetch | undefined,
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
        for (const found of collectSameOriginMatches(scriptRes.text, safeScript.url, urlPattern)) {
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
  const { send } = deps;
  const resolveHost =
    deps.resolveHost ?? ((hostname: string) => lookup(hostname, { all: true, verbatim: true }));

  const target = await assertSafePublicHttpsUrl(url, resolveHost);
  const first = await fetchBoundedText(target, send, "application/json, text/html;q=0.9");
  if (!first.ok) {
    throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_UNREACHABLE");
  }
  const direct = trySummarizeJson(first.text, target.url.toString());
  if (direct) return direct;

  if (!first.contentType.includes("html") && !/<html|swagger/i.test(first.text.slice(0, 1024))) {
    throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_INVALID_SPEC");
  }
  const candidates = await discoverSwaggerCandidates(first.text, target.url, send, resolveHost);
  for (const candidateUrl of candidates) {
    try {
      const safeCandidate = await assertSafePublicHttpsUrl(candidateUrl, resolveHost);
      const specRes = await fetchBoundedText(safeCandidate, send, "application/json");
      if (!specRes.ok) continue;
      const summary = trySummarizeJson(specRes.text, safeCandidate.url.toString());
      if (summary) return summary;
    } catch {
      // Try next discovered candidate on the same origin.
    }
  }
  throw new AppError(ErrorCode.BadRequest, "TEAM_OPENAPI_INVALID_SPEC");
}
