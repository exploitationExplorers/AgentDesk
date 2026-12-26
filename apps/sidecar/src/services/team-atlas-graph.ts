import { createHash } from "node:crypto";
import {
  teamCan,
  type AtlasNode,
  type AtlasSource,
  type TeamMemoryRecallInput,
} from "@agentdesk/shared";
import type { TeamAtlasService } from "./team-atlas";
import type { RoomRecord } from "./team-room-record";
import type { ProjectKnowledgeService } from "./project-knowledge";
import { reviewedMemory } from "./team-memory";

export function atlasGraph(sources: AtlasSource[]) {
  const nodes = new Map<string, AtlasNode>();
  const edges = new Map<string, { from: string; to: string }>();
  function node(kind: AtlasNode["kind"], label: string) {
    const id = createHash("sha256")
      .update(JSON.stringify([kind, label]))
      .digest("hex")
      .slice(0, 24);
    const current: AtlasNode = nodes.get(id) ?? { id, kind, label, references: [] };
    nodes.set(id, current);
    return current;
  }
  for (const source of sources) {
    const active = source.versions.filter((v) => v.status === "approved" || v.status === "pending");
    if (!active.length) continue;
    const topic = node("topic", source.topic);
    for (const version of active) {
      version.facts.forEach((fact, index) => {
        const target = node(fact.kind, fact.label);
        const ref = { sourceId: source.id, version: version.version, index };
        target.references.push(ref);
        topic.references.push(ref);
        edges.set(topic.id + target.id, { from: topic.id, to: target.id });
      });
    }
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

export async function atlasCommandContext(
  atlas: TeamAtlasService,
  record: RoomRecord,
  memberId: string,
  environment: TeamMemoryRecallInput["environment"] | undefined,
  base: ProjectKnowledgeService,
) {
  const reviewed = await reviewedMemory(base, record.id, environment);
  const me = record.members.find((m) => m.id === memberId);
  if (me && teamCan(record.room, me, "knowledge") && (!environment || environment === "test"))
    reviewed.eligible.push(...(await atlas.briefs(record.id)));
  return reviewed;
}
