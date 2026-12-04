import type Database from "better-sqlite3";
import { newId, nowIso } from "../util";
import { canRecallMemory } from "./memory-safety";

export type MemoryReviewEvidence = {
  id: string;
  text: string;
  conversation_id: string;
  created_at: string;
};

export function normalizeMemoryText(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 500);
}

export class MemoryOriginals {
  constructor(private readonly database: Database.Database) {}

  record(namespaces: readonly string[], input: string, conversationId: string | null): void {
    const text = normalizeMemoryText(input);
    if (text.length < 2 || !canRecallMemory(text)) return;
    const insert = this.database.prepare<[string, string, string | null, string, string]>(
      "INSERT INTO memory_originals (id, namespace, conversation_id, text, created_at) VALUES (?, ?, ?, ?, ?)",
    );
    for (const namespace of namespaces) {
      insert.run(newId(), namespace, conversationId, text, nowIso());
    }
  }

  containsQuote(namespace: string, conversationId: string | null, quote: string): boolean {
    const originals = this.database
      .prepare<[string, string | null, string | null], Pick<MemoryReviewEvidence, "text">>(
        `SELECT text FROM memory_originals WHERE namespace IN (?, 'user')
         AND (conversation_id = ? OR ? IS NULL) ORDER BY created_at DESC LIMIT 20`,
      )
      .all(namespace, conversationId, conversationId);
    return originals.some((original) => original.text.includes(quote));
  }

  reviewEvidence(namespace: string): MemoryReviewEvidence[] {
    return this.database
      .prepare<[string], MemoryReviewEvidence>(
        `SELECT id, text, conversation_id, created_at FROM memory_originals
         WHERE namespace = ? AND conversation_id IS NOT NULL ORDER BY created_at DESC, id LIMIT 24`,
      )
      .all(namespace)
      .filter((original) => canRecallMemory(original.text));
  }
}
