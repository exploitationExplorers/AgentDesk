import { atlasGraph } from "./team-atlas-graph";
import { randomUUID, createHash } from "node:crypto";
import {
  AppError,
  ErrorCode,
  AtlasImport,
  AtlasDecision,
  AtlasQuery,
  TeamAtlas,
  teamCan,
  type AtlasVersion,
  type AtlasEnvironment,
  type AtlasSource,
  type ProjectKnowledgeEntry,
  type ProjectKnowledgeReference,
} from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { TeamActor, RoomRecord } from "./team-room-record";
import { extractAtlas } from "./team-atlas-extract";

type Stored = Omit<AtlasSource, "conflicts"> & { digest: string; reviewers: string[] };
function stale(): never {
  throw new AppError(ErrorCode.Conflict, "TEAM_ATLAS_CHANGED");
}
function denied(): never {
  throw new AppError(ErrorCode.Forbidden, "TEAM_ATLAS_DENIED");
}
const published = (row: Stored) => row.versions.find((v) => v.status === "approved");
function conflictFields(row: Stored, rows: Stored[], candidate: AtlasVersion) {
  const fields = new Set<string>();
  for (const other of rows) {
    if (other.topic !== row.topic || other.format !== row.format) continue;
    const current = published(other);
    if (!current) continue;
    for (const fact of candidate.facts) {
      if (
        (fact.kind === "rule" || fact.kind === "field") &&
        current.facts.some(
          (old) => old.kind === fact.kind && old.label === fact.label && old.quote !== fact.quote,
        )
      )
        fields.add(fact.label);
    }
  }
  return [...fields];
}

export class TeamAtlasService {
  constructor(
    private business: BusinessDatabase,
    private documents: <T extends { id: string }>(name: string) => AsyncDocumentRepository<T>,
    private authorize: (actor: TeamActor, action: "knowledge" | "approve") => Promise<RoomRecord>,
  ) {}
  private store(roomId: string, environment: AtlasEnvironment) {
    return this.documents<Stored>("team_atlas:" + roomId + ":" + environment);
  }
  private access<T>(
    actor: TeamActor,
    env: AtlasEnvironment,
    write: boolean,
    action: (
      store: AsyncDocumentRepository<Stored>,
      owner: boolean,
      technical: boolean,
    ) => Promise<T>,
  ) {
    return this.business
      .transaction(async () => {
        if (actor.deviceId || actor.kind !== "human") denied();
        const record = await this.authorize(actor, write ? "approve" : "knowledge");
        const me = record.members.find((m) => m.id === actor.memberId && !m.revoked);
        if (!me || record.id !== actor.roomId || !teamCan(record.room, me, "knowledge")) denied();
        const owner = me.role === "owner";
        const technical =
          owner || (me.businessRole === "engineering" && teamCan(record.room, me, "api"));
        if ((env === "development" && !technical) || (write && !owner)) denied();
        return action(this.store(record.id, env), owner, technical);
      })
      .immediate();
  }
  read(actor: TeamActor, raw: unknown) {
    const { environment } = AtlasQuery.parse(raw);
    return this.access(actor, environment, false, async (store, owner, technical) => {
      const rows = (await store.list()).sort(
        (a, b) =>
          a.versions[0]!.createdAt.localeCompare(b.versions[0]!.createdAt) ||
          a.id.localeCompare(b.id),
      );
      const sources: AtlasSource[] = [];
      for (const row of rows) {
        if (!technical && row.format !== "markdown") continue;
        const versions = owner ? row.versions : row.versions.filter((v) => v.status === "approved");
        if (!versions.length) continue;
        const latest = versions.at(-1)!;
        sources.push({
          id: row.id,
          topic: row.topic,
          source: row.source,
          format: row.format,
          versions,
          revision: owner ? row.revision : latest.version,
          conflicts: owner && latest.status === "pending" ? conflictFields(row, rows, latest) : [],
        });
      }
      return TeamAtlas.parse({
        roomId: actor.roomId,
        environment,
        canReview: owner,
        canReadTechnical: technical,
        sources,
        ...atlasGraph(sources),
      });
    });
  }
  import(actor: TeamActor, raw: unknown) {
    const input = AtlasImport.parse(raw);
    return this.access(actor, input.environment, true, async (store) => {
      const { topic, format, source, content, commit } = input;
      const rows = await store.list();
      const found = rows.find((r) => r.source === source);
      if (found && (found.format !== format || found.topic !== topic)) stale();
      const digest = createHash("sha256")
        .update(JSON.stringify([content, commit]))
        .digest("hex");
      const previous = found?.versions.at(-1);
      if (
        found?.digest === digest &&
        previous &&
        (previous.status === "pending" || previous.status === "approved")
      )
        return { id: found.id, revision: found.revision, changed: false };
      if ((found?.revision ?? 0) !== input.expectedRevision || previous?.status === "pending")
        stale();
      if ((!found && rows.length >= 100) || (found && found.versions.length >= 50))
        throw new AppError(ErrorCode.Conflict, "TEAM_ATLAS_LIMIT");
      const row: Stored = found ?? {
        id: randomUUID(),
        source,
        topic,
        format,
        versions: [],
        revision: 0,
        digest,
        reviewers: [],
      };
      const facts = extractAtlas(input);
      if (
        format === "markdown" &&
        facts.some(
          (fact, i) =>
            (fact.kind === "field" || fact.kind === "rule") &&
            facts
              .slice(0, i)
              .some(
                (prev) =>
                  prev.kind === fact.kind && prev.label === fact.label && prev.quote !== fact.quote,
              ),
        )
      )
        throw new AppError(ErrorCode.Conflict, "TEAM_ATLAS_CONFLICT");
      row.versions.push({
        version: row.versions.length + 1,
        createdAt: new Date().toISOString(),
        status: "pending",
        facts,
        commit,
        shared: false,
      });
      row.digest = digest;
      row.revision++;
      await store.put(row);
      return { id: row.id, revision: row.revision, changed: true };
    });
  }
  decide(actor: TeamActor, raw: unknown) {
    const input = AtlasDecision.parse(raw);
    return this.access(actor, input.environment, true, async (store) => {
      const row = await store.get(input.id);
      if (!row || row.revision !== input.expectedRevision) stale();
      const active = published(row);
      const latest = row.versions.at(-1)!;
      const now = new Date().toISOString();
      if (
        input.share &&
        (input.action !== "approve" || row.format !== "markdown" || input.environment !== "test")
      )
        denied();
      if (input.action === "withdraw") {
        if (!active) stale();
        active.status = "withdrawn";
        active.reviewedAt = now;
        active.shared = false;
      } else {
        if (latest.status !== "pending") stale();
        if (input.action === "approve") {
          const others = (await store.list()).filter((other) => other.id !== row.id);
          if (conflictFields(row, others, latest).length)
            throw new AppError(ErrorCode.Conflict, "TEAM_ATLAS_CONFLICT");
          if (active) active.status = "superseded";
          latest.status = "approved";
          latest.shared = input.share;
        } else latest.status = "rejected";
        latest.reviewedAt = now;
      }
      row.reviewers.push(actor.memberId);
      row.revision++;
      await store.put(row);
      return { id: row.id, revision: row.revision, changed: true };
    });
  }

  async assertCurrent(actor: TeamActor, references?: ProjectKnowledgeReference[]) {
    const pins = references?.filter((ref) => ref.source.startsWith("atlas/test/"));
    if (!pins?.length) return;
    await this.access(actor, "test", false, async (store) => {
      for (const pin of pins) {
        const row = await store.get(pin.entryId);
        const current = row && published(row);
        if (!current?.shared || current.version !== pin.version || pin.projectId !== actor.roomId)
          stale();
      }
    });
  }

  // Only an owner-published test brief may leave the graph for team-wide Q&A.
  async briefs(roomId: string): Promise<ProjectKnowledgeEntry[]> {
    const rows = await this.store(roomId, "test").list();
    return rows.flatMap((row) => {
      const active = published(row);
      if (!active?.shared || row.format !== "markdown") return [];
      const { version, createdAt } = active;
      const content = active.facts.map((f) => f.location + " " + f.quote).join("\n");
      const review = { version, previousVersion: null, reviewedAt: active.reviewedAt! };
      return [
        {
          id: row.id,
          projectId: roomId,
          approvedVersion: version,
          updatedAt: review.reviewedAt,
          reviews: [review],
          revisions: [
            {
              title: row.topic + " · " + row.source.slice(0, 90),
              source: "atlas/test/" + row.source,
              version,
              createdAt,
              content,
            },
          ],
        },
      ];
    });
  }
}
