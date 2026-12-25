import {
  AppError,
  ErrorCode,
  TeamExperienceLessons,
  teamRevisionEvidence,
  type TeamExperienceDraft,
  type TeamTask,
} from "@agentdesk/shared";
import { canRecallMemory } from "./memory-safety";
import type { TeamDeliveryArchive } from "./team-delivery-history";
import type { RoomRecord } from "./team-room-record";

export function safeExperience(text: string) {
  const clean = text.normalize("NFKC");
  return canRecallMemory(text) && canRecallMemory(clean) && !/session[ _-]?token/iu.test(clean);
}

export function normalizedLesson(text: string) {
  const value = text.normalize("NFKC").replace(/\s+/gu, " ").trim();
  return value.replace(/(?<!\.)[。.]$/u, "") || value;
}

// Only accept the reviewer's explicit, standalone last line. Never fall back to report prose.
function lessonLine(report: string) {
  if (!safeExperience(report) || /```|~~~|[\p{Cf}\u2028\u2029]/u.test(report)) return;
  const line = report.trim().split(/\r?\n/).at(-1);
  const text = line?.match(/^(?:经验|lesson)\s*[:：]\s*(.+)$/iu)?.[1]?.trim();
  if (!text || text.length > 500 || !safeExperience(text)) return;
  if (
    /^(?:[$>#]|(?:git|npm|pnpm|npx|yarn|curl|sudo|bash|sh|node|python3?)\s)|https?:\/\/|`/iu.test(
      text,
    )
  )
    return;
  return text;
}

export function changedExperience(): never {
  throw new AppError(ErrorCode.Conflict, "TEAM_EXPERIENCE_CHANGED");
}

export async function reviewLessons(
  record: RoomRecord,
  archive: TeamDeliveryArchive,
  task: TeamTask,
  draft: TeamExperienceDraft,
): Promise<TeamExperienceLessons> {
  const { roomId, taskId, attempt, revision } = draft;
  const lessons: TeamExperienceLessons["lessons"] = [];
  const result = { roomId, taskId, attempt, revision, lessons };
  const [snapshot] = (await archive.history(taskId, { environment: "development" })).entries;
  if (
    !snapshot?.preview ||
    snapshot.action !== "approve" ||
    snapshot.attempt !== attempt ||
    snapshot.revision !== revision ||
    snapshot.baseRevision !== task.baseRevision ||
    snapshot.decidedAt !== draft.acceptedAt ||
    !snapshot.checks.satisfied ||
    snapshot.checks.passed !== draft.passedChecks ||
    snapshot.checks.total !== draft.passedChecks ||
    !snapshot.evidence.length
  )
    return result;

  // Revalidate the archived decision against live, attributed chat replies at the submitted version.
  const reports = new Map(
    teamRevisionEvidence({ ...task, status: "submitted" }, record.messages).map((report) => [
      report.id,
      report,
    ]),
  );
  const seen = new Set(draft.content.split("\n").map(normalizedLesson));
  for (const { messageId, requestId, reviewerConnectionId, files } of snapshot.evidence) {
    const report = reports.get(messageId);
    if (
      !report ||
      report.replyToId !== requestId ||
      report.authorConnectionId !== reviewerConnectionId ||
      report.reviewedDiff?.files !== files ||
      !(
        Date.parse(report.createdAt) >= Date.parse(snapshot.submittedAt) &&
        Date.parse(report.createdAt) <= Date.parse(snapshot.decidedAt)
      )
    )
      continue;
    const content = lessonLine(report.content);
    if (!content) continue;
    const key = normalizedLesson(content);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    lessons.push({ messageId, reviewerConnectionId, createdAt: report.createdAt, content });
  }
  return TeamExperienceLessons.parse(result);
}
