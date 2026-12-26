import {
  AppError,
  ErrorCode,
  AtlasFact,
  type AtlasImport,
  teamExecutionText,
} from "@agentdesk/shared";
import { z } from "zod";
import { canRecallMemory } from "./memory-safety";
import { extractDocument } from "./memory-document-extraction";

function invalid(): never {
  throw new AppError(ErrorCode.BadRequest, "TEAM_ATLAS_INVALID");
}
const operations = z.object({
  openapi: z.string().regex(/^3\./),
  paths: z.record(z.string(), z.record(z.string(), z.unknown())),
});
const operation = z.object({ summary: z.string().optional(), operationId: z.string().optional() });
const methods = new Set(["get", "post", "put", "delete", "patch", "head", "options", "trace"]);
function endpoints(text: string): AtlasFact[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    invalid();
  }
  const facts: AtlasFact[] = [];
  for (const [path, item] of Object.entries(operations.parse(raw).paths)) {
    if (!/^\/[\w./{}:-]{1,180}$/.test(path)) invalid();
    for (const [method, value] of Object.entries(item)) {
      if (!methods.has(method)) continue;
      const { summary, operationId } = operation.parse(value);
      const endpoint = method.toUpperCase() + " " + path;
      facts.push({
        kind: "api",
        label: summary?.trim() || operationId || endpoint,
        quote: [endpoint, summary, operationId].filter(Boolean).join(" · "),
        location: "#/paths/" + path.replaceAll("/", "~1") + "/" + method,
      });
    }
  }
  return facts;
}

const kinds = new Map<string, AtlasFact["kind"]>([
  ["角色", "role"],
  ["role", "role"],
  ["页面", "page"],
  ["page", "page"],
  ["规则", "rule"],
  ["rule", "rule"],
  ["字段", "field"],
  ["field", "field"],
  ["实体", "entity"],
  ["entity", "entity"],
]);
function lines(input: AtlasImport) {
  const facts: AtlasFact[] = [];
  const repository = input.format === "repository";
  let fence: string | undefined;
  for (const [i, raw] of input.content.split(/\r?\n/).entries()) {
    const quote = raw.trim();
    if (fence) {
      if (quote.startsWith(fence)) fence = undefined;
      continue;
    }
    fence = /^(?:\x60{3,}|~{3,})/.exec(quote)?.[0];
    if (fence || !quote || quote.startsWith(">") || quote.startsWith("#")) continue;
    const location = "L" + (i + 1);
    if (repository) {
      const field =
        /\b(?:prop|field)=["']([\w.]+)["']|^([\w]+)\??:\s*(?:number|string|boolean)\b/.exec(quote);
      const path = /["'\x60](\/[\w./{}:-]+)["'\x60]/.exec(quote)?.[1];
      const label = field?.[1] ?? field?.[2] ?? path;
      if (label) facts.push({ kind: field ? "field" : "api", label, quote, location });
      continue;
    }
    const m =
      /^(?:[-*+]\s+)?(角色|规则|页面|字段|实体|role|rule|page|field|entity)\s*[:：]\s*(.+)$/i.exec(
        quote,
      );
    if (m) {
      const value = m[2]!;
      facts.push({
        kind: kinds.get(m[1]!.toLowerCase())!,
        label: value
          .split(/[=＝：:]/, 1)[0]!
          .trim()
          .slice(0, 80),
        quote,
        location,
      });
    } else if (
      quote.length <= 480 &&
      /必须|不能|不得|禁止|不可|需要|应当|\b(?:must|shall)\b/i.test(quote)
    ) {
      facts.push({ kind: "rule", label: quote.slice(0, 32), quote, location });
    }
  }
  if (!repository)
    for (const item of extractDocument(input.content)) {
      if (!facts.some((f) => f.location === "L" + item.line))
        facts.push({
          kind: "entity",
          label: item.subject + " · " + item.predicate,
          quote: item.quote,
          location: "L" + item.line,
        });
    }
  return facts;
}

// Never fetch references, run project code or retain an unfiltered OpenAPI document.
export function extractAtlas(input: AtlasImport) {
  const text = [input.topic, input.source, input.content].join("\n");
  const unsafe =
    /(?:refresh[_-]?token|client[_-]?secret|passwd|session[_-]?token|access[_-]?token|api[_-]?key|password|secret|authorization|cookie)["'\s]*[:=]|(?:^|[^\w-])[\w-]{43}(?![\w-])/i;
  if (
    !canRecallMemory(text) ||
    text
      .split(/\r?\n/)
      .some((line) => line.length <= 4000 && teamExecutionText(line) !== line.trim()) ||
    unsafe.test(text)
  )
    invalid();
  const facts = input.format === "openapi" ? endpoints(input.content) : lines(input);
  if (!facts.length || facts.length > 80) invalid();
  const parsed = AtlasFact.array().parse(facts);
  if (
    parsed.some(
      (f) =>
        teamExecutionText(f.quote) !== f.quote || !canRecallMemory(f.quote) || unsafe.test(f.quote),
    )
  )
    invalid();
  if (
    input.format === "markdown" &&
    /(?:https?:\/\/|(?:^|[^a-z0-9])\/?(?:api|src|home|Users)\/|\.git\b|\.(?:tsx?|vue|jsx?)\b)/im.test(
      [input.topic, input.source, ...parsed.map((f) => f.quote)].join("\n"),
    )
  )
    invalid();
  return parsed;
}
