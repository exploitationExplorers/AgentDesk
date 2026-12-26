import {
  AppError,
  TeamMemoryGraph,
  currentProjectKnowledgeReview,
  teamDeliveryChecksPassed,
  teamExperienceSourcePrefix,
  type TeamDeliverySnapshot,
  type TeamMemoryGraphEdge,
  type TeamMemoryGraphNode,
  type TeamMemoryGraphRequest,
  type TeamTask,
} from "@agentdesk/shared";
import { extractDocument } from "./memory-document-extraction";
import { canRecallMemory } from "./memory-safety";
import type { reviewedMemory } from "./team-memory";

type ReviewedMemory = Awaited<ReturnType<typeof reviewedMemory>>;
type Environment = TeamMemoryGraphRequest["environment"];
const documentId = (id: string) => `entry:${id}`;
const deliveryId = (id: string) => `task:${id}`;
const excerpt = (text: string) => text.slice(0, 600).replace(/[\uD800-\uDBFF]$/, "");

// Reserve space for evidence from multiple documents even when one manual has hundreds of clauses.
function relationClues(document: TeamMemoryGraphNode, content: string) {
  try {
    const relations = extractDocument(content).filter((item) => item.kind === "relation");
    const nodes = relations.slice(0, 3).map((item, index): TeamMemoryGraphNode => ({
      ...document,
      id: `${document.id}:${document.version}:${item.line}:${index}`,
      kind: "relation",
      title: `${item.subject} · ${item.predicate} · ${item.object}`,
      excerpt: excerpt(item.quote),
      line: item.line,
    }));
    return { nodes, truncated: relations.length > nodes.length };
  } catch (error) {
    if (error instanceof AppError && error.message === "MEMORY_DOCUMENT_TOO_MANY_CANDIDATES")
      return { nodes: [], truncated: true };
    throw error;
  }
}

function reviewedDeliveries(roomId: string, tasks: readonly TeamTask[], environment: Environment) {
  return tasks
    .flatMap((task) => {
      if (
        task.roomId !== roomId ||
        task.status !== "approved" ||
        !task.delivery ||
        !teamDeliveryChecksPassed(task)
      )
        return [];
      if ((task.operationsHandoff?.environment ?? "development") !== environment) return [];
      const summary = task.operationsHandoff?.instructions ?? task.delivery.summary;
      if (!canRecallMemory(`${task.title}\n${summary}`)) return [];
      const node: TeamMemoryGraphNode = {
        id: deliveryId(task.id),
        kind: "delivery",
        title: task.title,
        source: task.id,
        version: task.delivery.revision,
        recordedAt: task.updatedAt,
        excerpt: excerpt(summary),
      };
      return [{ node, task }];
    })
    .sort((left, right) => right.node.recordedAt.localeCompare(left.node.recordedAt));
}

// Build the projection from an authorized snapshot. It never writes extracted claims
// into the knowledge store or promotes a delivery to a reviewed operating procedure.
export function projectTeamMemoryGraph(
  roomId: string,
  { environment, asOf, focusEntryId }: TeamMemoryGraphRequest,
  { eligible, decisions }: ReviewedMemory,
  tasks: readonly TeamTask[],
  history: readonly TeamDeliverySnapshot[] = [],
) {
  // Never infer earlier approvals from the current task or its mutable last update.
  const deliveries = asOf
    ? history
        .flatMap((task) => {
          if (
            !task.preview ||
            task.roomId !== roomId ||
            task.environment !== environment ||
            task.action !== "approve" ||
            task.decidedAt > asOf
          )
            return [];
          const node: TeamMemoryGraphNode = {
            id: deliveryId(task.taskId),
            kind: "delivery",
            source: task.taskId,
            version: task.revision,
            recordedAt: task.decidedAt,
            ...task.preview,
          };
          return [
            { node, task: { id: task.taskId, attempt: task.attempt, dependsOn: task.dependsOn } },
          ];
        })
        .sort((a, b) => b.node.recordedAt.localeCompare(a.node.recordedAt))
    : reviewedDeliveries(roomId, tasks, environment);
  const nodes: TeamMemoryGraphNode[] = [];
  const edges: TeamMemoryGraphEdge[] = [];
  const sources = new Map<string, string>();
  for (const { node, task } of deliveries.slice(0, 20)) {
    nodes.push(node);
    sources.set(`${teamExperienceSourcePrefix}${task.id}/${task.attempt}/${node.version}`, node.id);
    for (const dependency of task.dependsOn)
      edges.push({ from: node.id, to: deliveryId(dependency), kind: "depends_on" });
  }
  let truncated = deliveries.length > 20 || eligible.length > 20;
  const recent = [...eligible].sort((left, right) =>
    (currentProjectKnowledgeReview(right)?.reviewedAt ?? "").localeCompare(
      currentProjectKnowledgeReview(left)?.reviewedAt ?? "",
    ),
  );
  // Deep links may replace the last slot, but only within this authorized snapshot.
  const visibleEntries = recent.slice(0, 20);
  if (focusEntryId) {
    const focused = recent.find(
      (entry, index) =>
        index >= visibleEntries.length && entry.id === focusEntryId && entry.projectId === roomId,
    );
    if (focused) visibleEntries[visibleEntries.length - 1] = focused;
  }
  for (const entry of visibleEntries) {
    const review = currentProjectKnowledgeReview(entry);
    const revision = entry.revisions.find((item) => item.version === review?.version);
    if (!review || !revision || entry.projectId !== roomId) continue;
    const { source, title, content, version } = revision;
    const document: TeamMemoryGraphNode = {
      id: documentId(entry.id),
      kind: source.startsWith(teamExperienceSourcePrefix) ? "experience" : "document",
      title,
      excerpt: excerpt(content),
      source,
      version: String(version),
      recordedAt: review.reviewedAt,
    };
    nodes.push(document);
    const origin = sources.get(source);
    if (origin) edges.push({ from: document.id, to: origin, kind: "derived_from" });
    const clues = relationClues(document, content);
    truncated ||= clues.truncated;
    for (const clue of clues.nodes) {
      nodes.push(clue);
      edges.push({ from: document.id, to: clue.id, kind: "describes" });
    }
  }
  for (const { evidence, decision } of decisions) {
    const other = evidence.find((item) => item.entryId !== decision?.preferredEntryId);
    if (decision && other)
      edges.push({
        from: documentId(other.entryId),
        to: documentId(decision.preferredEntryId),
        kind: "resolved_with",
      });
  }
  const ids = new Set(nodes.map((node) => node.id));
  const visible = edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to));
  return TeamMemoryGraph.parse({
    roomId,
    environment,
    ...(asOf && { asOf }),
    nodes,
    edges: visible.slice(0, 300),
    truncated: truncated || visible.length > 300,
  });
}
