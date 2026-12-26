import {
  AppError,
  ErrorCode,
  teamCan,
  teamChatListening,
  teamExecutionText,
  TeamChatExcerptLimit,
  type DispatchBoard,
  type RankAssessment,
  type DispatchBatch,
  type DispatchRun,
  type TeamDetail,
  type ProjectKnowledgeEntry,
} from "@agentdesk/shared";
import { canRecallMemory } from "./memory-safety";

type Pin = DispatchRun["evidence"];
export type CloudTarget = NonNullable<DispatchBoard["cloud"]>;
export type DispatchRecord = {
  id: string;
  revision: number;
  grant?: { key: string; evidence: Pin };
  runs: DispatchRun[];
  batches?: DispatchBatch[];
  assessments?: RankAssessment[];
  cloudLease?: { id: string; policy: number };
};

export function samePin(a: Pin | undefined, b: Pin) {
  return a?.id === b.id && a.version === b.version;
}

export function clean(text: string) {
  return (
    text.length > 0 &&
    teamExecutionText(text) === text &&
    canRecallMemory(text) &&
    !/session[ _-]?token|[/\\`{}]|(?:^|\s)(?:import|export|function|const)\s+\w+\s*(?:from|=|\()|=>|[\w.+-]+@[\w.-]+\./iu.test(
      text,
    )
  );
}

export function conflict(): never {
  throw new AppError(ErrorCode.Conflict, "TEAM_DISPATCH_CHANGED");
}

export function denied(): never {
  throw new AppError(ErrorCode.Forbidden, "TEAM_DISPATCH_DENIED");
}

export function requireText(text: string) {
  if (!clean(text)) throw new AppError(ErrorCode.BadRequest, "TEAM_DISPATCH_UNSAFE");
}

export function safeAnswer(text: string) {
  // Inline field names in model answers often use Markdown delimiters.
  return clean(text.replace(/`([a-zA-Z_][a-zA-Z0-9_]{0,60})`/g, "$1"));
}

function projectRun(
  run: DispatchRun,
  detail: TeamDetail,
  briefs: DispatchBoard["briefs"],
): DispatchRun {
  const { destination } = run;
  if (!briefs.some((b) => samePin(b, run.evidence)))
    return { ...run, status: "stale", result: undefined, review: undefined };
  if (destination.kind === "cloud") {
    if (run.status === "running" && Date.now() - Date.parse(run.createdAt) > 60000)
      return { ...run, status: "failed" };
    return run;
  }
  const source = detail.messages.find((m) => m.id === run.messageId);
  const delivery = source?.deliveries?.find((d) => d.connectionId === destination.connectionId);
  if (!delivery) return { ...run, status: "failed" };
  if (delivery.status !== "replied") return { ...run, status: delivery.status };
  const reply = detail.messages.find(
    (m) => m.replyToId === run.messageId && m.authorConnectionId === destination.connectionId,
  );
  if (!reply || !safeAnswer(reply.content)) return { ...run, status: "failed" };
  return {
    ...run,
    status: run.review ? run.status : "review",
    replyId: reply.id,
    result: reply.content,
  };
}

export function projectBoard(
  record: DispatchRecord,
  detail: TeamDetail,
  entries: ProjectKnowledgeEntry[],
  model?: CloudTarget,
): DispatchBoard {
  const briefs = entries.flatMap((e) => {
    const current = e.revisions.find((r) => r.version === e.approvedVersion);
    if (
      !current ||
      current.content.length > TeamChatExcerptLimit ||
      !clean(current.content) ||
      !clean(current.title)
    )
      return [];
    return [{ id: e.id, version: current.version, title: current.title, excerpt: current.content }];
  });
  const listeners = detail.members.flatMap((member) =>
    teamCan(detail.room, member, "knowledge") && member.mount?.active !== false
      ? (member.connections ?? [])
          .filter((c) => teamChatListening(c))
          .map((c) => ({ id: c.id, name: c.name }))
      : [],
  );
  const today = new Date().toISOString().slice(0, 10);
  const used = record.runs.filter(
    (r) => r.destination.kind === "cloud" && r.createdAt.startsWith(today),
  );
  const grant = record.grant;
  const authorized =
    grant && model?.key === grant.key && briefs.some((b) => samePin(b, grant.evidence))
      ? grant.evidence
      : undefined;
  return {
    revision: record.revision,
    briefs,
    listeners,
    cloud: model && { ...model, authorized },
    roomRemaining: Math.max(0, 10 - used.length),
    memberRemaining: Math.max(0, 3 - used.filter((r) => r.requester === detail.me.id).length),
    runs: record.runs.map((r) => {
      const view = projectRun(r, detail, briefs);
      if (
        view.status === "running" &&
        view.destination.kind === "cloud" &&
        (record.cloudLease?.id !== r.id ||
          record.cloudLease.policy !== (detail.room.access?.revision ?? 0) ||
          view.destination.key !== model?.key)
      )
        return { ...view, status: "cancelled" };
      return view;
    }),
  };
}
