import type {
  AgentName,
  CollaborationMember,
  CollaborationMessage,
  MeshExecutorKind,
  MeshPeer,
  ToolCallRecord,
} from "@agentdesk/shared";
import type { MaskStore, Orchestrator } from "@agentdesk/agent-core";
import type { Db } from "../db/client";
import { nowIso } from "../util";
import type { ApprovalService } from "./approvals";
import { CollaborationService } from "./collaboration";
import { createCollaborationExecutor } from "./collaboration-executor";
import { MeshService } from "./mesh";
import type { ProviderService } from "./providers";
import type { AsyncDocumentRepository, TaskPersistence } from "./storage/async-ports";
import { TeamService } from "./team";
import { loadTeamImageConnector } from "./team-image-connector";
import { loadTeamOrderConnector } from "./team-order-connector";

export async function initCollaborationWithMesh(
  port: number,
  db: Db,
  providers: ProviderService,
  orchestrator: Orchestrator,
  approvals: ApprovalService,
  maskFactory: () => MaskStore | undefined,
  persistence: TaskPersistence,
): Promise<{ mesh: MeshService; collaboration: CollaborationService; team: TeamService }> {
  const mesh = new MeshService(port);
  const exec = createCollaborationExecutor(orchestrator, approvals, maskFactory, mesh);
  const collaboration = new CollaborationService(db, providers, exec, approvals, {
    persistence,
    mesh,
  });
  await collaboration.ready;
  mesh.onPeerJoined((peer) => void collaboration.syncMeshPeerMembers(peer));
  const team = new TeamService(
    db,
    persistence,
    loadTeamImageConnector(process.env.TEAM_IMAGE_CONNECTOR_FILE),
    loadTeamOrderConnector(process.env.TEAM_ORDER_CONNECTOR_FILE),
  );
  return { mesh, collaboration, team };
}

export function extractCollaborationEvidence(
  content: string,
  calls: ToolCallRecord[],
): CollaborationMessage["evidence"] {
  const urls = new Map<string, "tool" | "citation">();
  const collect = (text: string, kind: "tool" | "citation") => {
    for (const match of text.matchAll(/https?:\/\/[^\s<>"'\])}]+/g)) {
      const raw = match[0].replace(/[.,;，。；]+$/, "");
      try {
        const url = new URL(raw);
        if (url.username || url.password) continue;
        if (!urls.has(url.href) || kind === "tool") urls.set(url.href, kind);
      } catch {
        // Ignore malformed URLs in prose.
      }
      if (urls.size >= 30) break;
    }
  };
  collect(content, "citation");
  for (const call of calls) if (!call.isError) collect(JSON.stringify(call.result) ?? "", "tool");
  return [...urls].slice(0, 30).map(([url, kind]) => ({ url, kind }));
}

const EXECUTOR_META: Record<MeshExecutorKind, { title: string; agent: AgentName }> = {
  codex: { title: "Codex", agent: "reviewer" },
  cursor: { title: "Cursor", agent: "code" },
  "claude-code": { title: "Claude Code", agent: "orchestrator" },
  gemini: { title: "Gemini", agent: "research" },
  orchestrator: { title: "Agent", agent: "orchestrator" },
};

export function presentMeshMember(
  member: CollaborationMember,
  mesh?: { isPeerConnected: (peerId: string) => boolean },
): CollaborationMember | null {
  // An on-demand desktop inbox must never fall through to a configured model provider.
  if (member.modelSelection.providerId === "local-inbox") return { ...member, available: false };
  if (!member.modelSelection.providerId.startsWith("mesh:")) return null;
  const peerId = member.modelSelection.providerId.slice(5);
  const online = mesh?.isPeerConnected(peerId) ?? false;
  return {
    ...member,
    available: online,
    unavailableReason: online ? undefined : "远端设备已离线",
  };
}

export async function syncMeshPeerCollaborationMembers(
  members: AsyncDocumentRepository<CollaborationMember>,
  peer: MeshPeer,
): Promise<CollaborationMember[]> {
  const synced: CollaborationMember[] = [];
  for (const executor of peer.executors) {
    const meta = EXECUTOR_META[executor] ?? EXECUTOR_META.orchestrator;
    const id = `mesh-${peer.id}-${executor}`;
    const existing = await members.get(id);
    const saved = await members.put({
      id,
      name: `${meta.title} [${peer.name}]`,
      agent: meta.agent,
      modelSelection: { providerId: `mesh:${peer.id}`, model: executor },
      createdAt: existing?.createdAt ?? nowIso(),
      available: true,
    });
    synced.push(saved);
  }
  return synced;
}
