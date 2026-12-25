import type { TeamDetail, TeamMessage } from "@agentdesk/shared";

export type TeamMemberItem = TeamDetail["members"][number];
export type TeamConnectionItem = NonNullable<TeamMemberItem["connections"]>[number];
export type TeamDeliveryItem = NonNullable<TeamMessage["deliveries"]>[number];
export type TeamDeliveryStatus = TeamDeliveryItem["status"];
export type WorkflowStepStatus = TeamDeliveryStatus | "stale" | "done";
export type WorkflowStepKind = "request" | "handoff" | "followup" | "reply" | "receipt";

export interface ConnectionDirectoryEntry {
  connection: TeamConnectionItem;
  member: TeamMemberItem;
}

export interface WorkflowStep {
  id: string;
  messageId: string;
  seq: number;
  label: string;
  executor?: string;
  authorKind: TeamMessage["authorKind"];
  kind: WorkflowStepKind;
  status: WorkflowStepStatus;
}

export interface ActiveDeliveryEntry {
  id: string;
  messageId: string;
  seq: number;
  connectionId: string;
  name: string;
  executor?: string;
  status: "queued" | "running" | "stale";
  handoffFrom?: string;
}

export interface MessageTrailInfo {
  parent?: TeamMessage;
  parentAuthorLabel?: string;
  isHandoff: boolean;
  isFollowup: boolean;
  isChainedHandoff: boolean;
  replyByConnectionId: Map<string, TeamMessage>;
}

export interface TeamChatGraph {
  membersById: Map<string, TeamMemberItem>;
  connectionsById: Map<string, ConnectionDirectoryEntry>;
  messagesById: Map<string, TeamMessage>;
  taskTitles: Map<string, string>;
  tasksBySource: Map<string, TeamDetail["tasks"]>;
  activeConnections: ConnectionDirectoryEntry[];
  ruleReplyCounts: Map<string, number>;
  recipients: { id: string; label: string }[];
  trailByMessageId: Map<string, MessageTrailInfo>;
  workflowSteps: WorkflowStep[];
  activeDeliveries: ActiveDeliveryEntry[];
  handoffCount: number;
}

const STALE_DELIVERY_MS = 25000;

export function isDeliveryStale(delivery: TeamDeliveryItem, now = Date.now()): boolean {
  if (delivery.status !== "running") return false;
  const parsed = Date.parse(delivery.updatedAt);
  return !Number.isNaN(parsed) && now - parsed > STALE_DELIVERY_MS;
}

export function truncateMessageExcerpt(content: string, maxLength = 44): string {
  const text = Array.from(content.replace(/\s+/g, " ").trim());
  return text.length > maxLength ? `${text.slice(0, maxLength).join("")}…` : text.join("");
}

export function resolveAuthorShortName(
  message: TeamMessage,
  membersById: Map<string, TeamMemberItem>,
  connectionsById: Map<string, ConnectionDirectoryEntry>,
  systemLabel: string,
): string {
  if (message.authorKind === "system") return systemLabel;
  return (
    resolveAgentExecutor(message, membersById, connectionsById) ??
    membersById.get(message.authorId)?.name ??
    systemLabel
  );
}

export function resolveAgentExecutor(
  message: TeamMessage,
  membersById: Map<string, TeamMemberItem>,
  connectionsById: Map<string, ConnectionDirectoryEntry>,
): string | undefined {
  if (message.authorKind !== "agent") return undefined;
  const member = membersById.get(message.authorId);
  return (
    message.authorConnectionName ??
    (message.authorConnectionId
      ? connectionsById.get(message.authorConnectionId)?.connection.name
      : undefined) ??
    member?.executor
  );
}

export function buildTeamChatGraph(data: TeamDetail, systemLabel: string): TeamChatGraph {
  const membersById = new Map(data.members.map((member) => [member.id, member] as const));
  const connectionsById = new Map<string, ConnectionDirectoryEntry>(
    data.members.flatMap((member) =>
      (member.connections ?? []).map(
        (connection) => [connection.id, { connection, member }] as const,
      ),
    ),
  );
  const messagesById = new Map(data.messages.map((message) => [message.id, message] as const));
  const taskTitles = new Map(data.tasks.map((task) => [task.id, task.title] as const));
  const tasksBySource = new Map<string, TeamDetail["tasks"]>();
  for (const task of data.tasks) {
    if (!task.sourceMessageId) continue;
    const bucket = tasksBySource.get(task.sourceMessageId) ?? [];
    bucket.push(task);
    tasksBySource.set(task.sourceMessageId, bucket);
  }
  const activeConnections = data.members
    .filter((member) => !member.revoked)
    .flatMap((member) => (member.connections ?? []).map((connection) => ({ connection, member })));
  const recipients = activeConnections.map(({ connection, member }) => ({
    id: connection.id,
    label: `${member.name} · ${connection.name}`,
  }));

  // The server assigns increasing sequence numbers and only accepts existing parents.
  const ruleReplyCounts = new Map<string, number>();
  const rootById = new Map<string, string>();
  const repliesByParentId = new Map<string, Map<string, TeamMessage>>();
  for (const message of data.messages) {
    if (message.ruleRootId)
      ruleReplyCounts.set(message.ruleRootId, (ruleReplyCounts.get(message.ruleRootId) ?? 0) + 1);
    const parentRoot = message.replyToId && rootById.get(message.replyToId);
    rootById.set(message.id, parentRoot || message.id);
    if (message.authorKind !== "agent" || !message.replyToId) continue;
    const replies = repliesByParentId.get(message.replyToId) ?? new Map<string, TeamMessage>();
    const connectionId = message.authorConnectionId ?? message.authorId;
    if (!replies.has(connectionId)) replies.set(connectionId, message);
    repliesByParentId.set(message.replyToId, replies);
  }

  const now = Date.now();
  const trailByMessageId = new Map<string, MessageTrailInfo>();
  const activeDeliveries: ActiveDeliveryEntry[] = [];
  let handoffCount = 0;

  for (const message of data.messages) {
    const parent = message.replyToId ? messagesById.get(message.replyToId) : undefined;
    const hasDeliveries = Boolean(message.deliveries?.length);
    const isHandoff =
      message.authorKind === "agent" && parent?.authorKind === "human" && hasDeliveries;
    const isFollowup = message.authorKind === "agent" && parent?.authorKind === "agent";
    const isChainedHandoff = isFollowup && hasDeliveries;

    const replyByConnectionId = repliesByParentId.get(message.id) ?? new Map<string, TeamMessage>();
    for (const delivery of message.deliveries ?? []) {
      if (delivery.status === "running" || delivery.status === "queued") {
        const connectionEntry = connectionsById.get(delivery.connectionId);
        const targetName = connectionEntry?.connection.name ?? delivery.name;
        const stale = isDeliveryStale(delivery, now);
        activeDeliveries.push({
          id: `${message.id}:${delivery.connectionId}`,
          messageId: message.id,
          seq: message.seq,
          connectionId: delivery.connectionId,
          name: targetName,
          executor: targetName,
          status: stale ? "stale" : delivery.status,
          handoffFrom:
            message.authorKind === "agent"
              ? resolveAuthorShortName(message, membersById, connectionsById, systemLabel)
              : undefined,
        });
      }
    }

    trailByMessageId.set(message.id, {
      parent,
      parentAuthorLabel: parent
        ? resolveAuthorShortName(parent, membersById, connectionsById, systemLabel)
        : undefined,
      isHandoff,
      isFollowup,
      isChainedHandoff,
      replyByConnectionId,
    });
  }

  // Derive the live workflow strip purely from the latest real collaborative thread.
  const latestCollaborative = [...data.messages]
    .reverse()
    .find(
      (message) =>
        message.authorKind !== "system" &&
        (Boolean(message.deliveries?.length) ||
          Boolean(message.replyToId) ||
          Boolean(message.operationReceipt) ||
          Boolean(message.importReceipt)),
    );

  const workflowSteps: WorkflowStep[] = [];
  if (latestCollaborative) {
    const rootId = rootById.get(latestCollaborative.id);
    const threadMessages = data.messages.filter(
      (message) => message.authorKind !== "system" && rootById.get(message.id) === rootId,
    );

    for (const message of threadMessages) {
      const trail = trailByMessageId.get(message.id);
      if (trail?.isHandoff || trail?.isChainedHandoff) handoffCount += 1;
      const label = resolveAuthorShortName(message, membersById, connectionsById, systemLabel);
      const executor = resolveAgentExecutor(message, membersById, connectionsById);
      const isReceipt = Boolean(message.operationReceipt || message.importReceipt);
      const kind: WorkflowStepKind = isReceipt
        ? "receipt"
        : message.authorKind === "human"
          ? "request"
          : trail?.isHandoff || trail?.isChainedHandoff
            ? "handoff"
            : trail?.isFollowup
              ? "followup"
              : "reply";

      workflowSteps.push({
        id: `msg-${message.id}`,
        messageId: message.id,
        seq: message.seq,
        label,
        executor,
        authorKind: message.authorKind,
        kind,
        status: "done",
      });

      for (const delivery of message.deliveries ?? []) {
        if (trail?.replyByConnectionId.has(delivery.connectionId)) continue;
        const connectionEntry = connectionsById.get(delivery.connectionId);
        const targetName = connectionEntry?.connection.name ?? delivery.name;
        const stale = isDeliveryStale(delivery, now);
        workflowSteps.push({
          id: `del-${message.id}-${delivery.connectionId}`,
          messageId: message.id,
          seq: message.seq,
          label: targetName,
          executor: targetName,
          authorKind: "agent",
          kind: message.authorKind === "agent" ? "handoff" : "reply",
          status: stale ? "stale" : delivery.status,
        });
      }
    }
  }

  return {
    membersById,
    connectionsById,
    messagesById,
    taskTitles,
    tasksBySource,
    activeConnections,
    ruleReplyCounts,
    recipients,
    trailByMessageId,
    workflowSteps: workflowSteps.length >= 2 ? workflowSteps.slice(-10) : [],
    activeDeliveries,
    handoffCount,
  };
}
