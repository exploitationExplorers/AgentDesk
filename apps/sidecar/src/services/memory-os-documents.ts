import { randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  MemoryDocumentCandidate,
  MemoryDocumentDecision,
  MemoryDocumentInput,
  MemoryDocumentReview,
  MemoryDocumentSummary,
} from "@agentdesk/shared";
import { extractDocument, Proposal } from "./memory-document-extraction";
import { decisionText, decisionTitle, fingerprint, prepareReview } from "./memory-document-review";
import { requireMemory, sanitizeMemory } from "./memory-os-policy";
import { canonical } from "./memory-os-relations";
import type { MemoryOsStore } from "./memory-os-store";
import { canRecallMemory } from "./memory-safety";

function stale(): never {
  throw new AppError(ErrorCode.Conflict, "MEMORY_DOCUMENT_REFRESH_REQUIRED");
}

/** The desktop owner is the only reviewer. No team, MCP or automatic ingestion path. */
export class MemoryDocuments {
  constructor(private readonly store: MemoryOsStore) {}

  list() {
    const { raw } = this.store;
    requireMemory(raw);
    return MemoryDocumentSummary.array().parse(
      raw
        .prepare(
          `
      SELECT d.id,d.title,d.created_at AS createdAt,count(c.id) AS total,
      count(c.id)-count(c.reviewed) AS pending FROM memory_personal_documents d
      LEFT JOIN memory_personal_candidates c ON c.document_id=d.id
      GROUP BY d.id ORDER BY d.created_at DESC,d.rowid DESC`,
        )
        .all(),
    );
  }

  get(id: string) {
    return this.store.raw.transaction(() => this.read(id))();
  }

  private read(id: string): MemoryDocumentReview {
    const { raw } = this.store;
    requireMemory(raw);
    const doc = raw
      .prepare<[string], { title: string; content: string; createdAt: string }>(
        "SELECT title,content,created_at AS createdAt FROM memory_personal_documents WHERE id=?",
      )
      .get(id);
    if (!doc) throw new AppError(ErrorCode.NotFound, "MEMORY_DOCUMENT_NOT_FOUND");
    const rows = raw
      .prepare<[string], { proposal: string; reviewed: string | null }>(
        "SELECT proposal,reviewed FROM memory_personal_candidates WHERE document_id=? ORDER BY rowid",
      )
      .all(id);
    const pending = rows
      .filter((row) => !row.reviewed)
      .map((row) => Proposal.parse(JSON.parse(row.proposal)));
    const project = prepareReview(
      this.store.listNodes("personal", "default"),
      pending,
      this.aliases(),
    );
    const candidates = rows.map((row) =>
      row.reviewed
        ? MemoryDocumentCandidate.parse(JSON.parse(row.reviewed))
        : project(Proposal.parse(JSON.parse(row.proposal))),
    );
    return MemoryDocumentReview.parse({
      ...doc,
      id,
      pending: pending.length,
      total: rows.length,
      candidates,
    });
  }

  private aliases() {
    const rows = this.store.raw
      .prepare<[], { subject: string; alternative: string }>(
        `
      SELECT json_extract(reviewed,'$.subject') AS subject,json_extract(reviewed,'$.object') AS alternative
      FROM memory_personal_candidates WHERE reviewed IS NOT NULL AND json_extract(reviewed,'$.kind')='alias'
      AND json_extract(reviewed,'$.decision.action')='accept'`,
      )
      .all();
    return new Map(rows.map((row) => [canonical(row.alternative), row.subject]));
  }

  importDocument(input: unknown) {
    const { raw } = this.store;
    requireMemory(raw);
    const document = MemoryDocumentInput.parse(input);
    if (!canRecallMemory(document.title) || !canRecallMemory(document.content))
      throw new AppError(ErrorCode.BadRequest, "UNSAFE_MEMORY_TEXT");
    const title = sanitizeMemory(document.title);
    const content = sanitizeMemory(document.content);
    const digest = fingerprint([title, content]);
    const proposals = extractDocument(content);
    return raw
      .transaction(() => {
        requireMemory(raw);
        const prior = raw
          .prepare<[string], { id: string }>(
            "SELECT id FROM memory_personal_documents WHERE fingerprint=?",
          )
          .get(digest);
        if (prior) return this.read(prior.id);
        const id = randomUUID();
        raw
          .prepare(
            "INSERT INTO memory_personal_documents(id,fingerprint,title,content,created_at) VALUES(?,?,?,?,?)",
          )
          .run(id, digest, title, content, new Date().toISOString());
        const insert = raw.prepare(
          "INSERT INTO memory_personal_candidates(id,document_id,proposal) VALUES(?,?,?)",
        );
        for (const proposal of proposals) insert.run(proposal.id, id, JSON.stringify(proposal));
        return this.read(id);
      })
      .immediate();
  }

  decide(input: unknown) {
    const request = MemoryDocumentDecision.parse(input);
    const { raw } = this.store;
    return raw
      .transaction(() => {
        const document = this.read(request.documentId);
        const item = document.candidates.find((candidate) => candidate.id === request.candidateId);
        if (!item || item.revision !== request.revision) stale();
        if (item.decision) {
          if (item.decision.action !== request.action) stale();
          return document;
        }
        const { action } = request;
        if (
          action !== "reject" &&
          (item.blocked || (action === "replace") !== item.conflicts.length > 0)
        )
          stale();
        const result =
          item.kind === "relation" && action !== "reject"
            ? this.apply(item)
            : { nodeId: null, episodeId: null };
        const decision = { ...result, action, decidedAt: new Date().toISOString() };
        const updated = raw
          .prepare(
            "UPDATE memory_personal_candidates SET reviewed=? WHERE id=? AND document_id=? AND reviewed IS NULL",
          )
          .run(JSON.stringify({ ...item, decision }), item.id, document.id);
        if (updated.changes !== 1) stale();
        return this.read(document.id);
      })
      .immediate();
  }

  private apply(item: MemoryDocumentCandidate) {
    const episode = this.store.recordEpisode({
      content: item.quote,
      sourceAgent: "document-review",
    });
    const { node } = this.store.upsertNode({
      kind: "decision",
      title: decisionTitle(item),
      content: decisionText(item),
      sourceEpisodeId: episode.id,
    });
    // Title-based versioning already retires the direct predecessor. Other sources
    // can describe the same rule under different titles, including bounded rules.
    for (const prior of item.conflicts) {
      if (prior.nodeId !== node.id) this.store.supersedeDecision(prior.nodeId, node);
    }
    return { nodeId: node.id, episodeId: episode.id };
  }
}
