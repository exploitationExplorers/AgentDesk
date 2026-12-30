import { z } from "zod";
import { TeamImageRecordId, TeamImageUrl } from "./team-operation";
import { BrandRankRequest } from "./team-order-operation";
import { TeamSopStatus } from "./team-automation";

const brief = z.string().trim().min(1).max(800);
export const TeamWorkDraft = z.string().trim().min(1).max(3600);
export const TeamWorkKind = z.enum(["rank", "image", "inspection", "campaign", "script"]);
export type TeamWorkKind = z.infer<typeof TeamWorkKind>;
export const TeamWorkJob = z.discriminatedUnion("kind", [
  BrandRankRequest.extend({ kind: z.literal("rank") }),
  z.strictObject({ kind: z.literal("image"), targetId: TeamImageRecordId, value: TeamImageUrl }),
  z.strictObject({ kind: z.literal("inspection"), brief }),
  z.strictObject({ kind: z.enum(["campaign", "script"]), brief }),
]);
export type TeamWorkJob = z.infer<typeof TeamWorkJob>;
export const TeamWorkInput = z.strictObject({
  requestId: z.uuid(),
  job: TeamWorkJob,
  draft: TeamWorkDraft.optional(),
  assignTo: z.uuid().optional(),
});
export type TeamWorkInput = z.infer<typeof TeamWorkInput>;
const current = z.strictObject({ revision: z.int().positive() });
export const TeamWorkRevision = current.extend({
  action: z.literal("draft"),
  draft: TeamWorkDraft,
});
const reviewNote = z.string().trim().min(1).max(300);
export const TeamWorkDecision = z.discriminatedUnion("action", [
  TeamWorkRevision,
  current.extend({ action: z.literal("prepare"), playbookId: z.uuid().optional() }),
  current.extend({ action: z.literal("return"), reason: reviewNote }),
  current.extend({ action: z.literal("record"), note: reviewNote }),
  current.extend({ action: z.literal("approve"), scheduledFor: z.iso.datetime().optional() }),
  current.extend({ action: z.enum(["cancel", "finish"]) }),
]);
export type TeamWorkDecision = z.infer<typeof TeamWorkDecision>;
export const TeamWorkItem = z.strictObject({
  id: z.uuid(),
  roomId: z.uuid(),
  memberId: z.uuid(),
  connectionId: z.uuid().optional(),
  origin: z.enum(["agent", "human"]),
  job: TeamWorkJob,
  revision: z.int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  status: z.enum([
    "requested",
    "review",
    "returned",
    "approved",
    "scheduled",
    "finished",
    "cancelled",
    "linked",
    "blocked",
  ]),
  draft: TeamWorkDraft.optional(),
  reason: z.string().max(300).optional(),
  reviewerId: z.uuid().optional(),
  scheduledFor: z.iso.datetime().optional(),
  operationId: z.uuid().optional(),
  operationStatus: z
    .enum([
      "pending",
      "approved",
      "rejected",
      "executing",
      "needs_review",
      "revoked",
      "completed",
      "conflicted",
    ])
    .optional(),
  runId: z.uuid().optional(),
  runStatus: TeamSopStatus.optional(),
});
export type TeamWorkItem = z.infer<typeof TeamWorkItem>;
// History and operator receipts are a separate, human-only view. Keep the board wire format stable.
const edition = z.strictObject({
  version: z.int().positive(),
  source: z.enum(["human", "agent"]).optional(),
});
export const TeamWorkEditions = edition.extend({
  previous: z
    .array(
      edition.extend({
        draft: TeamWorkDraft,
        reason: reviewNote,
        reviewerId: z.uuid(),
        returnedAt: z.iso.datetime(),
      }),
    )
    .max(3),
  approvedAt: z.iso.datetime().optional(),
  receipt: z
    .strictObject({
      version: z.int().positive(),
      memberId: z.uuid(),
      note: reviewNote,
      recordedAt: z.iso.datetime(),
    })
    .optional(),
  finishedBy: z.uuid().optional(),
});
export type TeamWorkEditions = z.infer<typeof TeamWorkEditions>;
export const TeamWorkContentQuery = z.strictObject({
  revision: z
    .string()
    .regex(/^[1-9]\d{0,14}$/)
    .transform(Number),
});
export const TeamWorkContent = TeamWorkEditions.extend({
  roomId: z.uuid(),
  viewerId: z.uuid(),
  workId: z.uuid(),
  revision: z.int().positive(),
  status: z.enum(["review", "returned", "approved", "scheduled", "finished"]),
  draft: TeamWorkDraft,
  ready: z.boolean(),
});
export type TeamWorkContent = z.infer<typeof TeamWorkContent>;

export const TeamWorkCheck = z.strictObject({
  roomId: z.uuid(),
  memberId: z.uuid(),
  connectionId: z.uuid(),
});
export type TeamWorkCheck = z.infer<typeof TeamWorkCheck>;
export const TeamWorkChecked = TeamWorkCheck.extend({ checkedAt: z.iso.datetime() });
export type TeamWorkChecked = z.infer<typeof TeamWorkChecked>;
export const TeamWorkTarget = TeamWorkCheck.extend({ id: z.uuid(), revision: z.int().positive() });
export const TeamWorkPickup = TeamWorkTarget.extend({ pickupId: z.uuid().optional() });
export type TeamWorkPickup = z.infer<typeof TeamWorkPickup>;
export const TeamWorkOffer = z.strictObject({ item: TeamWorkItem, pickupId: z.uuid() });
export const TeamWorkReceived = TeamWorkTarget.extend({ receivedAt: z.iso.datetime() });
export const TeamWorkDispatch = z.strictObject({
  checks: z.array(TeamWorkChecked.pick({ connectionId: true, checkedAt: true })),
  pickups: z.array(TeamWorkReceived.omit({ roomId: true, memberId: true })).max(200),
});
export type TeamWorkDispatch = z.infer<typeof TeamWorkDispatch>;

export const TeamWorkBoard = z.strictObject({
  roomId: z.uuid(),
  memberId: z.uuid(),
  allowed: z.array(TeamWorkKind),
  connections: z.array(z.strictObject({ id: z.uuid(), name: z.string().min(1) })),
  rank: z.enum(["unavailable", "preview", "ready"]),
  image: z.boolean(),
  playbooks: z.array(z.strictObject({ id: z.uuid(), title: z.string().max(120) })),
  items: z.array(TeamWorkItem).max(200),
  dispatch: TeamWorkDispatch.optional(),
});
export type TeamWorkBoard = z.infer<typeof TeamWorkBoard>;

export function isWorkContent(
  job: TeamWorkJob,
): job is Extract<TeamWorkJob, { kind: "campaign" | "script" }> {
  return job.kind === "campaign" || job.kind === "script";
}

export function awaitingWorkPickup(item: TeamWorkItem) {
  return (
    !!item.connectionId &&
    isWorkContent(item.job) &&
    (item.status === "requested" || item.status === "returned")
  );
}
export function workReceivedAt(board: TeamWorkBoard, item: TeamWorkItem) {
  if (item.roomId !== board.roomId || !awaitingWorkPickup(item)) return;
  return board.dispatch?.pickups.find(
    (p) => p.id === item.id && p.connectionId === item.connectionId && p.revision === item.revision,
  )?.receivedAt;
}

// One input contract for browser and mobile. Keep edits distinct from an identical network retry.
export function prepareTeamWork(
  kind: TeamWorkKind,
  text: string,
  extra: string,
  assignee: string,
  previous: TeamWorkInput | undefined,
  newId: () => string,
) {
  const content = kind === "campaign" || kind === "script";
  const fields = TeamWorkInput.safeParse({
    requestId: previous?.requestId ?? newId(),
    job:
      kind === "rank"
        ? { kind, instruction: text }
        : kind === "image"
          ? { kind, targetId: text, value: extra }
          : { kind, brief: text },
    ...(content && extra.trim() ? { draft: extra } : {}),
    ...(content && assignee ? { assignTo: assignee } : {}),
  });
  if (!fields.success) return;
  const input = fields.data;
  if (!previous || JSON.stringify(previous) === JSON.stringify(input)) return input;
  return { ...input, requestId: newId() };
}
export function workText(job: TeamWorkJob) {
  return job.kind === "rank" ? job.instruction : job.kind === "image" ? job.targetId : job.brief;
}
export function teamWorkStage(item: TeamWorkItem) {
  if (item.status !== "linked") return item.status;
  return item.operationStatus ?? item.runStatus ?? "linked";
}
