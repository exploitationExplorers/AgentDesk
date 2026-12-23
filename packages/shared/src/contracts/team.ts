import { TeamImportStage } from "./team-import";
import { TeamAccessPolicy, TeamBusinessRole, TeamMount } from "./team-access";
import { z } from "zod";
import { ProjectKnowledgeReference } from "./project-knowledge";

const Id = z.string().min(1).max(128);
const Text = z.string().trim().min(1);
export const TeamRoomGoal = Text.max(12000);
export const TeamRevision = z.string().regex(/^[a-f0-9]{40}$/);
export const TeamRepository = z
  .string()
  .url()
  .max(500)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash
      );
    } catch {
      return false;
    }
  }, "使用不含凭据的 HTTPS 仓库地址");
export const PrimaryTeamRepositoryId = "primary";
export const TeamRoomRepositoryLimit = 20;
export const TeamRepositoryInput = z.strictObject({
  name: Text.max(100),
  repository: TeamRepository,
  baseRevision: TeamRevision,
});
export type TeamRepositoryInput = z.infer<typeof TeamRepositoryInput>;
export const TeamRepositoryBinding = TeamRepositoryInput.extend({ id: Id });
export type TeamRepositoryBinding = z.infer<typeof TeamRepositoryBinding>;

export function teamRepositoryKey(repository: string): string {
  return repository.replace(/\/$/, "").replace(/\.git$/, "");
}

const TeamRoomFields = {
  name: Text.max(100),
  ownerName: Text.max(80),
  goal: TeamRoomGoal,
  repository: TeamRepository.optional(),
  baseRevision: TeamRevision.optional(),
};
const hasValidRepositoryPair = (value: { repository?: string; baseRevision?: string }) =>
  Boolean(value.repository) === Boolean(value.baseRevision);
export const TeamRoomInput = z
  .strictObject(TeamRoomFields)
  .refine(hasValidRepositoryPair, "绑定代码仓库时必须同时提供起始提交 SHA");
export type TeamRoomInput = z.infer<typeof TeamRoomInput>;
const AdditionalTeamRepositories = TeamRepositoryInput.array().max(TeamRoomRepositoryLimit - 1);
export const TeamRoomCreationInput = z
  .strictObject({
    ...TeamRoomFields,
    additionalRepositories: AdditionalTeamRepositories.optional(),
  })
  .refine(hasValidRepositoryPair, "绑定代码仓库时必须同时提供起始提交 SHA");
export type TeamRoomCreationInput = z.infer<typeof TeamRoomCreationInput>;
export const TeamProjectTemplate = z
  .strictObject({
    name: Text.max(100),
    goal: TeamRoomGoal,
    repository: TeamRepository,
    baseRevision: TeamRevision,
    additionalRepositories: AdditionalTeamRepositories.optional(),
    version: z.literal(1),
  })
  .refine(({ repository, additionalRepositories }) => {
    const keys = [
      repository,
      ...(additionalRepositories ?? []).map((entry) => entry.repository),
    ].map(teamRepositoryKey);
    return new Set(keys).size === keys.length;
  }, "Each repository must be unique");
export type TeamProjectTemplate = z.infer<typeof TeamProjectTemplate>;
export const TeamProjectTemplateFileLimit = 64 * 1024;
export const TeamRoom = z.object({
  id: Id,
  ownerId: Id,
  name: Text.max(100),
  goal: TeamRoomGoal,
  repository: TeamRepository.optional(),
  baseRevision: TeamRevision.optional(),
  access: TeamAccessPolicy.optional(),
  createdAt: z.string(),
  additionalRepositories: z.array(TeamRepositoryBinding).optional(),
});
export type TeamRoom = z.infer<typeof TeamRoom>;

export function teamRepositories(room: TeamRoom): TeamRepositoryBinding[] {
  const primary: TeamRepositoryBinding[] =
    room.repository && room.baseRevision
      ? [
          {
            id: PrimaryTeamRepositoryId,
            name: "主仓库",
            repository: room.repository,
            baseRevision: room.baseRevision,
          },
        ]
      : [];
  return [...primary, ...(room.additionalRepositories ?? [])];
}
export const TeamWorkerCapabilities = z.strictObject({
  runnerVersion: Text.max(40),
  protocolVersion: z.number().int().min(1).max(10).default(1),
  executorKind: z.enum(["codex", "claude", "gemini", "cursor", "custom"]),
  tools: z.array(Text.max(40)).max(20).default([]),
  shareExecution: z.boolean().default(false),
});
export type TeamWorkerCapabilities = z.infer<typeof TeamWorkerCapabilities>;
export const TeamMember = z.object({
  id: Id,
  roomId: Id,
  name: z.string(),
  role: z.enum(["owner", "member"]),
  businessRole: TeamBusinessRole.optional(),
  mount: TeamMount.optional(),
  revoked: z.boolean(),
  connectedAt: z.string().optional(),
  executor: z.string().optional(),
  workerSeenAt: z.string().optional(),
  workerRepositorySeenAt: z.record(Id, z.iso.datetime()).optional(),
  workerRepositoryCapabilities: z.record(Id, TeamWorkerCapabilities).optional(),
  workerCapabilities: TeamWorkerCapabilities.optional(),
});
export type TeamMember = z.infer<typeof TeamMember>;
export const TeamSession = z.object({ token: z.string(), member: TeamMember, room: TeamRoom });
export type TeamSession = z.infer<typeof TeamSession>;
export const TeamMessageContentLimit = 12000;
export const TeamMessageInput = z.strictObject({
  requestId: Id,
  content: Text.max(TeamMessageContentLimit),
  replyToId: Id.optional(),
  mentionIds: z.array(Id).max(30).default([]),
});
export type TeamMessageInput = z.infer<typeof TeamMessageInput>;
export const TeamTaskFollowUpInput = TeamMessageInput.pick({ requestId: true, content: true });
export type TeamTaskFollowUpInput = z.infer<typeof TeamTaskFollowUpInput>;
export const TeamMessage = TeamMessageInput.omit({ requestId: true }).extend({
  id: Id,
  roomId: Id,
  taskId: z.uuid().optional(),
  importReceipt: z
    .object({
      id: z.uuid(),
      stage: TeamImportStage,
      fixes: z.number(),
      warnings: z.number(),
      rows: z.number(),
      failed: z.number().optional(),
    })
    .optional(),
  operationReceipt: z
    .object({
      operationId: z.uuid(),
      tool: z.enum(["project.goal.update", "record.image.update", "record.order.update"]),
      status: z.enum([
        "pending",
        "approved",
        "rejected",
        "revoked",
        "executing",
        "needs_review",
        "completed",
        "conflicted",
      ]),
      environment: z.enum(["test", "production"]).optional(),
      restoration: z.boolean(),
      check: z.object({ surface: z.enum(["web", "app", "api"]), matches: z.boolean() }).optional(),
    })
    .optional(),
  seq: z.number().int().positive(),
  authorId: Id,
  authorKind: z.enum(["human", "agent", "system"]),
  createdAt: z.string(),
});
export type TeamMessage = z.infer<typeof TeamMessage>;
export const TeamTaskInput = z.strictObject({
  sourceMessageId: Id.optional(),
  title: Text.max(200),
  instructions: Text.max(16000),
  assigneeId: Id,
  repositoryId: Id.optional(),
  kind: z.enum(["develop", "integrate"]).default("develop"),
  requiredCheck: Text.max(40).optional(),
  dependsOn: z.array(Id).max(30).default([]),
  acceptance: z.array(Text.max(1000)).min(1).max(20),
});
export type TeamTaskInput = z.infer<typeof TeamTaskInput>;
export const TeamTaskPlanInput = z.strictObject({
  requestId: z.string().uuid(),
  sourceMessageId: Id,
  assignments: z
    .array(
      TeamTaskInput.omit({ sourceMessageId: true }).extend({
        matchedExecutor: Text.max(80).optional(),
        prerequisitePositions: z.array(z.number().int().min(0).max(19)).max(19).default([]),
      }),
    )
    .min(1)
    .max(20),
});
export type TeamTaskPlanInput = z.infer<typeof TeamTaskPlanInput>;
export const TeamCheck = z.strictObject({
  name: Text.max(160),
  exitCode: z.number().int().min(0).max(255),
});
export const TeamDelivery = z.strictObject({
  revision: TeamRevision,
  summary: Text.max(12000),
  checks: z.array(TeamCheck).min(1).max(20),
});
export type TeamDelivery = z.infer<typeof TeamDelivery>;
export const TeamOperationsHandoff = z.strictObject({
  environment: z.literal("test"),
  interfaceVersion: Text.max(100),
  instructions: Text.max(2000),
});
export type TeamOperationsHandoff = z.infer<typeof TeamOperationsHandoff>;
export const TeamTask = TeamTaskInput.extend({
  id: z.string().uuid(),
  roomId: Id,
  branch: z.string().regex(/^agentdesk\/[a-f0-9-]{36}-[1-9][0-9]*$/),
  baseRevision: TeamRevision,
  status: z.enum(["queued", "running", "blocked", "submitted", "approved", "cancelled"]),
  attempt: z.number().int(),
  progress: z.string(),
  executionRequestedAt: z.string().optional(),
  leaseExpiresAt: z.string().optional(),
  delivery: TeamDelivery.optional(),
  operationsHandoff: TeamOperationsHandoff.optional(),
  review: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TeamTask = z.infer<typeof TeamTask>;
export const TeamDetail = z.object({
  room: TeamRoom,
  me: TeamMember,
  members: z.array(TeamMember),
  messages: z.array(TeamMessage),
  tasks: z.array(TeamTask),
});
export type TeamDetail = z.infer<typeof TeamDetail>;
export const TeamCredentialInput = z.strictObject({ code: Text.max(256), name: Text.max(80) });
export const TeamClaimInput = z.strictObject({
  repository: TeamRepository.optional(),
  capabilities: TeamWorkerCapabilities.optional(),
});
export const TeamTaskReassignInput = z.strictObject({
  assigneeId: Id,
  note: Text.max(500).optional(),
});
export type TeamTaskReassignInput = z.infer<typeof TeamTaskReassignInput>;
export const TeamClaim = z.object({
  task: TeamTask,
  lease: z.string(),
  room: TeamRoom,
  dependencies: z.array(TeamTask),
  taskKnowledge: z.literal(true).optional(),
  taskMemory: z.literal(true).optional(),
});
export type TeamClaim = z.infer<typeof TeamClaim>;
export const TeamProgressInput = z.strictObject({
  lease: Text.max(256),
  progress: Text.max(1000),
});
export const TeamTaskKnowledgeInput = TeamProgressInput.pick({ lease: true });
export const TeamTaskKnowledge = z.object({
  text: z.string().max(20_000),
  references: z.array(ProjectKnowledgeReference).min(1),
});
export type TeamTaskKnowledge = z.infer<typeof TeamTaskKnowledge>;
export const TeamSubmitInput = TeamProgressInput.pick({ lease: true })
  .extend({ delivery: TeamDelivery })
  .strict();
export const TeamReviewInput = z.strictObject({
  action: z.enum(["approve", "revise", "cancel", "retry"]),
  note: Text.max(4000),
  // Older review clients send only the action and note.
  expectedDelivery: z
    .strictObject({ attempt: z.number().int().positive(), revision: TeamRevision })
    .optional(),
  operationsHandoff: TeamOperationsHandoff.optional(),
});
export type TeamReviewInput = z.infer<typeof TeamReviewInput>;
export const TeamControlInput = z.strictObject({
  action: z.enum(["accept", "stop", "retry"]),
});

export {
  TeamExecutionEntryInput,
  TeamExecutionEntry,
  TeamExecutionBatch,
  TeamExecutionPage,
  type TeamExecutionInput,
} from "./team-execution-log";
