import type Database from "better-sqlite3";
import { AppError, ErrorCode } from "@agentdesk/shared";
import { z } from "zod";

const Table = z.enum(["memory_os_nodes", "memory_os_pyramid", "memory_os_alarms"]);
type Table = z.infer<typeof Table>;
const Row = z.record(z.string(), z.union([z.number(), z.string(), z.null()]));
const Change = z.object({ table: Table, id: z.string(), before: Row.nullable(), after: Row });
type Change = z.infer<typeof Change>;

function read(raw: Database.Database, table: Table, id: string) {
  return Row.nullable().parse(raw.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id) ?? null);
}

// Only journal rows touched by this run. Later edits must win over an old undo request.
export class MemoryUndo {
  private readonly changes: Change[] = [];
  constructor(private readonly raw: Database.Database) {}

  track(table: Table, id: string | undefined, change: () => string) {
    const before = id ? read(this.raw, table, id) : null;
    const key = change();
    const after = read(this.raw, table, key);
    if (!after) throw new Error("Missing memory change");
    this.changes.push({ table, id: key, before, after });
    return key;
  }

  save(adrId: string) {
    this.raw
      .prepare("INSERT INTO memory_os_undo(adr_id,changes) VALUES (?,?)")
      .run(adrId, JSON.stringify(this.changes));
  }
}

export function undoConsolidation(raw: Database.Database, adrId: string) {
  const journal = raw
    .prepare<[string], { changes: string }>("SELECT changes FROM memory_os_undo WHERE adr_id=?")
    .get(adrId);
  if (!journal) throw new AppError(ErrorCode.Conflict, "MEMORY_UNDO_UNAVAILABLE");
  const changes = Change.array().parse(JSON.parse(journal.changes));
  for (const { table, id, before, after } of changes.reverse()) {
    const current = read(raw, table, id);
    if (!current || JSON.stringify(current) !== JSON.stringify(after))
      throw new AppError(ErrorCode.Conflict, "MEMORY_UNDO_CONFLICT");
    if (before) {
      const columns = Object.keys(current).filter((name) => name !== "id");
      raw
        .prepare(`UPDATE ${table} SET ${columns.map((name) => `${name}=?`).join(",")} WHERE id=?`)
        .run(...columns.map((column) => before[column]), id);
    } else {
      if (table === "memory_os_nodes") {
        if (raw.prepare("SELECT 1 FROM memory_os_hyperedge_members WHERE node_id=?").get(id))
          throw new AppError(ErrorCode.Conflict, "MEMORY_UNDO_CONFLICT");
        raw.prepare("DELETE FROM memory_os_evidence WHERE node_id=?").run(id);
        raw.prepare("DELETE FROM memory_os_vectors WHERE node_id=?").run(id);
      }
      raw.prepare(`DELETE FROM ${table} WHERE id=?`).run(id);
    }
  }
  raw.prepare("DELETE FROM memory_os_processed WHERE adr_id=?").run(adrId);
  raw.prepare("DELETE FROM memory_os_undo WHERE adr_id=?").run(adrId);
}
