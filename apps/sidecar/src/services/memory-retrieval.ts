import type Database from "better-sqlite3";
import { Memory, type MemoryIndex, type MemoryKind } from "@agentdesk/shared";
import { canRecallMemory } from "./memory-safety";

const CJK_STOP = new Set(
  "的了是在我你吗呢吧啊哦呀和与或及把被就也都还很这那个有不没到从对为而什哪怎么".split(""),
);
const INDEX_LINES = 200;
const INDEX_BYTES = 25 * 1024;
const TOPIC_LABEL_LENGTH = 72;

export const MEMORY_KIND_LABEL: Record<MemoryKind, string> = {
  preference: "偏好",
  fact: "事实",
  decision: "决定",
  feedback: "反馈",
  reference: "参考",
};

export interface MemoryRow {
  id: string;
  namespace: string;
  kind: string;
  text: string;
  tokens: string;
  source: string;
  conversation_id: string | null;
  created_at: string;
  updated_at: string;
  scope: string;
  status: string;
  workspace: string | null;
  evidence: string | null;
  supersedes_id: string | null;
  review_target_id: string | null;
  expires_at: string | null;
}

interface MemoryReadScope {
  namespaces: readonly string[];
  now: string;
  canRecall: (text: string) => boolean;
}

// FTS5's unicode61 tokenizer cannot split unspaced Chinese sentences into words.
export function memoryTokens(text: string): string[] {
  const tokens = new Set<string>();
  const lower = text.toLowerCase();
  for (const word of lower.match(/[a-z0-9]{2,}/g) ?? []) tokens.add(word);
  for (const sequence of lower.match(/[\u4e00-\u9fff]+/g) ?? []) {
    const characters = [...sequence];
    for (let index = 0; index + 1 < characters.length; index++) {
      const first = characters[index] ?? "";
      const second = characters[index + 1] ?? "";
      if (!CJK_STOP.has(first) && !CJK_STOP.has(second)) tokens.add(first + second);
    }
  }
  return [...tokens];
}

export function rowToMemory(row: MemoryRow): Memory {
  return Memory.parse({
    id: row.id,
    namespace: row.namespace,
    kind: row.kind,
    text: row.text,
    source: row.source,
    conversationId: row.conversation_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    scope: row.scope,
    status: row.status,
    workspace: row.workspace,
    evidence: row.evidence,
    supersedesId: row.supersedes_id,
    reviewTargetId: row.review_target_id,
    expiresAt: row.expires_at,
  });
}

export function listActiveMemories(
  database: Database.Database,
  namespace: string,
  now: string,
): Memory[] {
  return database
    .prepare<[string, string], MemoryRow>(
      "SELECT * FROM memories WHERE namespace = ? AND status = 'active' AND (expires_at IS NULL OR expires_at > ?) ORDER BY updated_at DESC, id",
    )
    .all(namespace, now)
    .filter((row) => canRecallMemory(row.text))
    .map(rowToMemory);
}

export function recallMemories(
  database: Database.Database,
  { query, namespaces, now, canRecall, limit }: MemoryReadScope & { query: string; limit: number },
): Memory[] {
  const tokens = memoryTokens(query);
  if (!tokens.length) return [];
  const match = tokens
    .slice(0, 32)
    .map((token) => `"${token}"`)
    .join(" OR ");
  const placeholders = namespaces.map(() => "?").join(",");
  try {
    const rows = database
      .prepare<unknown[], MemoryRow>(
        `SELECT m.* FROM memories_fts JOIN memories m ON m.rowid = memories_fts.rowid
        WHERE memories_fts MATCH ? AND m.namespace IN (${placeholders}) AND m.status = 'active'
        AND (m.expires_at IS NULL OR m.expires_at > ?) ORDER BY bm25(memories_fts), m.updated_at DESC LIMIT ?`,
      )
      .all(match, ...namespaces, now, limit);
    return rows.filter((row) => canRecall(row.text)).map(rowToMemory);
  } catch (error) {
    console.error("[memory] fts recall failed", error);
    const wanted = new Set(tokens);
    return database
      .prepare<unknown[], MemoryRow>(
        `SELECT * FROM memories WHERE namespace IN (${placeholders}) AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)`,
      )
      .all(...namespaces, now)
      .map((row) => ({
        row,
        score: row.tokens.split(" ").filter((token) => token && wanted.has(token)).length,
      }))
      .filter(({ row, score }) => score > 0 && canRecall(row.text))
      .sort((left, right) => right.score - left.score)
      .slice(0, limit)
      .map(({ row }) => rowToMemory(row));
  }
}

export function renderMemoryIndex(
  database: Database.Database,
  { namespaces, now, canRecall }: MemoryReadScope,
): MemoryIndex {
  const placeholders = namespaces.map(() => "?").join(",");
  const rows = database
    .prepare<unknown[], MemoryRow>(
      `SELECT * FROM memories WHERE namespace IN (${placeholders})
      AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)
      ORDER BY updated_at DESC, id`,
    )
    .iterate(...namespaces, now);
  const lines = ["# MEMORY.md", ""];
  let size = Buffer.byteLength(lines.join("\n") + "\n");
  for (const row of rows) {
    if (!canRecall(row.text) || !/^[\w-]{1,128}$/.test(row.id)) continue;
    const item = rowToMemory(row);
    const prefix = item.text
      .replace(/[<>[\]\\]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const label = [...prefix].slice(0, TOPIC_LABEL_LENGTH).join("");
    const line = `- [${item.id}.md] ${item.scope === "project" ? "项目" : "用户"} · ${MEMORY_KIND_LABEL[item.kind]} · ${label}${label.length < prefix.length ? "…" : ""}`;
    const nextSize = size + Buffer.byteLength(line + "\n");
    if (lines.length >= INDEX_LINES || nextSize > INDEX_BYTES)
      return { markdown: lines.join("\n") + "\n", count: lines.length - 2, truncated: true };
    lines.push(line);
    size = nextSize;
  }
  return { markdown: lines.join("\n") + "\n", count: lines.length - 2, truncated: false };
}
