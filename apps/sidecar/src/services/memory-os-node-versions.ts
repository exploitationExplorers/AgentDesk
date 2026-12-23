import type Database from "better-sqlite3";
import {
  AppError,
  ErrorCode,
  type MemoryGraphNode,
  type MemoryGraphNodeInput,
  type MemoryOsScope,
} from "@agentdesk/shared";

export interface RawNodeRow {
  id: string;
  scope: MemoryOsScope;
  namespace: string;
  kind: MemoryGraphNode["kind"];
  title: string;
  content: string;
  trigger_phrase: string | null;
  strength: number;
  recall_count: number;
  pinned: number;
  status: MemoryGraphNode["status"];
  valid_from: string;
  invalid_at: string | null;
  last_recalled_at: string;
  source_episode_id: string | null;
  created_at: string;
  updated_at: string;
}

export function mapNode(row: RawNodeRow): MemoryGraphNode {
  return {
    id: row.id,
    scope: row.scope,
    namespace: row.namespace,
    kind: row.kind,
    title: row.title,
    content: row.content,
    triggerPhrase: row.trigger_phrase,
    strength: row.strength,
    recallCount: row.recall_count,
    pinned: Boolean(row.pinned),
    status: row.status,
    validFrom: row.valid_from,
    invalidAt: row.invalid_at,
    lastRecalledAt: row.last_recalled_at,
    sourceEpisodeId: row.source_episode_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function planNodeVersion(
  raw: Database.Database,
  input: MemoryGraphNodeInput,
  cleanTitle: string,
  now: string,
) {
  const validFrom = input.validFrom ? new Date(input.validFrom).toISOString() : now;
  const end = input.invalidAt ? new Date(input.invalidAt).toISOString() : null;
  if (input.validFrom && end && end <= validFrom)
    throw new AppError(ErrorCode.BadRequest, "MEMORY_INVALID_INTERVAL");
  // An open-ended, late decision belongs between its business-time neighbours.
  // A bounded historical observation remains independent evidence for review.
  const decision = input.kind === "decision";
  const backfill = decision && validFrom < now && !end;
  const lookupAt = decision ? validFrom : now;
  const existing = raw
    .prepare<
      {
        scope: string;
        namespace: string;
        title: string;
        kind: string;
        backfill: number;
        lookupAt: string;
        end: string | null;
      },
      RawNodeRow
    >(
      `
      SELECT * FROM memory_os_nodes WHERE scope=@scope AND namespace=@namespace AND title=@title COLLATE NOCASE
      AND (kind=@kind OR (kind='habit' AND @kind='preference'))
      AND ((status='active' AND (@kind!='decision' OR invalid_at IS @end))
        OR (@backfill=1 AND status='superseded' AND invalid_at IS NOT NULL))
      AND valid_from<=@lookupAt AND (invalid_at IS NULL OR invalid_at>@lookupAt)
      ORDER BY valid_from DESC, rowid DESC LIMIT 1`,
    )
    .get({
      scope: input.scope,
      namespace: input.namespace,
      title: cleanTitle,
      kind: input.kind,
      backfill: Number(backfill),
      lookupAt,
      end,
    });
  const next = backfill ? nextDecision(raw, input, cleanTitle, validFrom, now) : undefined;
  // A withdrawn successor can leave a known end without a visible replacement.
  const priorEnd = backfill ? existing?.invalid_at : null;
  const invalidAt =
    priorEnd && (!next || priorEnd < next.valid_from) ? priorEnd : (next?.valid_from ?? end);
  const successorId = next && next.valid_from === invalidAt ? next.id : undefined;
  const live = validFrom <= now && (!invalidAt || invalidAt > now);
  return { existing, validFrom, invalidAt, live, backfill, successorId };
}

function nextDecision(
  raw: Database.Database,
  input: MemoryGraphNodeInput,
  title: string,
  start: string,
  now: string,
) {
  return raw
    .prepare<[string, string, string, string, string], { id: string; valid_from: string }>(
      `
      SELECT id, valid_from FROM memory_os_nodes WHERE scope=? AND namespace=? AND title=? COLLATE NOCASE
      AND kind='decision' AND (status='superseded' OR (status IN ('active','archived') AND invalid_at IS NULL))
      AND valid_from>? AND valid_from<=?
      AND (invalid_at IS NULL OR invalid_at>valid_from) ORDER BY valid_from, rowid DESC LIMIT 1
    `,
    )
    .get(input.scope, input.namespace, title, start, now);
}
