import {
  approvedTeamSkills,
  TeamExperienceQuery,
  ProjectKnowledgeInput,
  ProjectKnowledgeUpdate,
  teamExperienceSourcePrefix,
  TeamDeliveryHistoryQuery,
  TeamMemoryGraphQuery,
  type TeamMemoryRecallInput,
  type TeamSkillPin,
  AppError,
  ErrorCode,
  type TeamTask,
  type TeamTaskKnowledge,
} from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import { TeamDeliveryArchive } from "./team-delivery-history";
import { historicalTeamMemory } from "./team-memory-history";
import { projectTeamMemoryGraph } from "./team-memory-graph";
import { TeamReminders } from "./team-reminders";
import { TeamExperience } from "./team-experience";
import { reviewedContext, reviewedMemory } from "./team-memory";
import type { TeamMemoryIndex } from "./team-memory-index";
import { ProjectKnowledgeService } from "./project-knowledge";
import { fetchTeamOpenApiSummary } from "./team-openapi-fetch";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { TeamActor, RoomRecord } from "./team-room-record";
import { requireCapability } from "./team-access";

export function knowledgeAccess(
  access: (actor: TeamActor, owner: boolean) => Promise<{ record: RoomRecord }>,
) {
  return async (actor: TeamActor, action: "knowledge" | "plan" | "approve") => {
    if (actor.kind !== "human") throw new AppError(ErrorCode.Forbidden, "TEAM_HUMAN_REQUIRED");
    const { record } = await access(actor, action === "approve");
    if (action !== "approve") requireCapability(record, actor.memberId, action);
    return record;
  };
}

export class TeamKnowledge {
  constructor(
    private readonly business: BusinessDatabase,
    private readonly documents: <T extends { id: string }>(
      name: string,
    ) => AsyncDocumentRepository<T>,
    private readonly authorize: (
      actor: TeamActor,
      action: "knowledge" | "plan" | "approve",
    ) => Promise<RoomRecord>,
    private readonly index?: TeamMemoryIndex,
  ) {}

  list(actor: TeamActor) {
    return this.manage(actor, (knowledge, roomId) => knowledge.list(roomId));
  }

  // Called inside the chat transaction after checking both members and the pinned connection.
  async reviewedForChat(roomId: string) {
    return (await reviewedMemory(this.forRoom(roomId), roomId)).eligible;
  }

  deliveryArchive(roomId: string) {
    return new TeamDeliveryArchive(roomId, this.documents(`team_delivery_history:${roomId}`));
  }

  deliveryHistory(actor: TeamActor, taskId: string, raw: unknown) {
    const query = TeamDeliveryHistoryQuery.parse(raw);
    return this.manage(actor, async (_, roomId, record) => {
      if (!record.tasks.some((t) => t.roomId === roomId && t.id === taskId))
        throw new AppError(ErrorCode.NotFound, "TEAM_TASK_NOT_FOUND");
      return this.deliveryArchive(roomId).history(taskId, query);
    });
  }

  async graph(actor: TeamActor, input: unknown) {
    const query = TeamMemoryGraphQuery.parse(input);
    const snapshot = await this.manage(actor, async (knowledge, roomId, record) => ({
      roomId,
      reviewed: query.asOf
        ? await historicalTeamMemory(knowledge, roomId, query.environment, query.asOf)
        : await reviewedMemory(knowledge, roomId, query.environment),
      tasks: record.tasks,
      history: query.asOf ? await this.deliveryArchive(roomId).approved(query) : [],
    }));
    return projectTeamMemoryGraph(
      snapshot.roomId,
      query,
      snapshot.reviewed,
      snapshot.tasks,
      snapshot.history,
    );
  }

  async contextForCommand(
    actor: TeamActor,
    query: string,
    previousQuestion?: string,
    environment?: TeamMemoryRecallInput["environment"],
  ) {
    const read = () =>
      this.manage(
        actor,
        (knowledge, roomId) => reviewedMemory(knowledge, roomId, environment),
        "plan",
      );
    const initial = await read();
    if (!this.index || !initial.eligible.length)
      return reviewedContext(initial, query, previousQuestion);
    // Remote ranking runs outside the business transaction. Recheck membership and revisions on return.
    const scores = await this.index
      .rank(actor.roomId, initial.eligible, query)
      .catch(() => undefined);
    return reviewedContext(await read(), query, previousQuestion, scores, initial.eligible);
  }

  private experience<T>(actor: TeamActor, operation: (service: TeamExperience) => Promise<T>) {
    return this.manage(
      actor,
      (knowledge, roomId, record) =>
        operation(
          new TeamExperience(
            record,
            knowledge,
            this.documents(`team_experience:${roomId}`),
            this.deliveryArchive(roomId),
          ),
        ),
      "approve",
    );
  }

  private reminders<T>(actor: TeamActor, operation: (service: TeamReminders) => Promise<T>) {
    return this.manage(
      actor,
      (_knowledge, roomId, record) =>
        operation(
          new TeamReminders(
            record,
            this.documents(`team_reminders:${roomId}:${actor.memberId}`),
            this.documents(`team_deadlines:${roomId}`),
          ),
        ),
      "approve",
    );
  }
  taskDeadlines(actor: TeamActor) {
    return this.reminders(actor, (service) => service.loadDeadlines());
  }
  changeTaskDeadline(actor: TeamActor, input: unknown) {
    return this.reminders(actor, (service) => service.changeDeadline(input));
  }
  reminderQueue(actor: TeamActor) {
    return this.reminders(actor, (service) => service.list());
  }
  decideReminder(actor: TeamActor, input: unknown) {
    return this.reminders(actor, (service) => service.decide(input));
  }

  experienceQueue(actor: TeamActor, input: unknown = {}) {
    return this.experience(actor, (service) => service.queue(TeamExperienceQuery.parse(input)));
  }

  previewExperience(actor: TeamActor, input: unknown) {
    return this.experience(actor, (service) => service.preview(input));
  }

  reviewExperience(actor: TeamActor, input: unknown) {
    return this.experience(actor, (service) => service.review(actor.memberId, input));
  }

  create(actor: TeamActor, input: unknown) {
    return this.manage(actor, async (knowledge, roomId) => {
      const draft = ProjectKnowledgeInput.parse(input);
      if (draft.source.startsWith(teamExperienceSourcePrefix))
        throw new AppError(ErrorCode.BadRequest, "TEAM_EXPERIENCE_RESERVED");
      return knowledge.create(roomId, draft);
    });
  }

  revise(actor: TeamActor, entryId: string, input: unknown) {
    return this.manage(actor, async (knowledge, roomId) => {
      const draft = ProjectKnowledgeUpdate.parse(input);
      const original = (await knowledge.list(roomId)).find((item) => item.id === entryId)
        ?.revisions[0]?.source;
      // Corrections keep the accepted delivery's provenance and development scope.
      if (
        original !== draft.source &&
        (original?.startsWith(teamExperienceSourcePrefix) ||
          draft.source.startsWith(teamExperienceSourcePrefix))
      )
        throw new AppError(ErrorCode.BadRequest, "TEAM_EXPERIENCE_RESERVED");
      return knowledge.revise(roomId, entryId, draft);
    });
  }

  approve(actor: TeamActor, entryId: string, input: unknown) {
    return this.manage(
      actor,
      (knowledge, roomId) => knowledge.approve(roomId, entryId, input),
      "approve",
    );
  }

  async fetchOpenApi(actor: TeamActor, input: unknown) {
    // Authorize before performing any outbound network fetch; never hold a DB transaction open during I/O.
    await this.manage(actor, async () => undefined, "knowledge");
    return fetchTeamOpenApiSummary(input);
  }

  async skill(roomId: string, pin: TeamSkillPin) {
    const skills = approvedTeamSkills(await this.forRoom(roomId).list(roomId));
    const skill = skills.find(
      (item) => item.entryId === pin.entryId && item.version === pin.version,
    );
    if (!skill) throw new AppError(ErrorCode.Conflict, "TEAM_SKILL_UNAVAILABLE");
    return skill;
  }

  async contextForTask(
    authorize: () => Promise<{
      task: TeamTask;
      tasks: TeamTask[];
      checkLease: () => void;
      pin?: TeamSkillPin;
    }>,
  ) {
    const read = () =>
      this.business
        .transaction(async () => {
          const { task, tasks, checkLease, pin } = await authorize();
          const query = [task.title, task.instructions, ...task.acceptance].join("\n");
          const reviewed =
            task.kind === "develop"
              ? await reviewedMemory(this.forRoom(task.roomId), task.roomId, "development")
              : { eligible: [], decisions: [] };
          const skill =
            task.kind === "develop" && pin ? await this.skill(task.roomId, pin) : undefined;
          checkLease();
          return { task, tasks, query, reviewed, skill };
        })
        .immediate();
    const initial = await read();
    const indexed = initial.reviewed.eligible;
    const index = indexed.length > 0 ? this.index : undefined;
    // Ranking can outlive a lease or an approval. Never hold the room lock while calling the encoder.
    const scores = index
      ? await index.rank(initial.task.roomId, indexed, initial.query).catch(() => undefined)
      : undefined;
    const { task, tasks, query, reviewed, skill } = index ? await read() : initial;
    if (
      task.attempt !== initial.task.attempt ||
      task.id !== initial.task.id ||
      task.roomId !== initial.task.roomId ||
      query !== initial.query
    )
      throw new AppError(ErrorCode.Conflict, "TEAM_TASK_CONTEXT_CHANGED");
    const context = reviewedContext(reviewed, query, undefined, scores, indexed);
    const knowledge = skill ? this.withPinnedSkill(context, skill) : (context ?? null);
    return { task, tasks, knowledge };
  }

  private withPinnedSkill(
    context: ReturnType<typeof reviewedContext>,
    {
      content,
      source,
      title,
      version,
      entryId,
      projectId,
    }: Awaited<ReturnType<TeamKnowledge["skill"]>>,
  ): TeamTaskKnowledge {
    const text = JSON.stringify({ source, version, excerpt: content });
    if (text.length > 20000) throw new AppError(ErrorCode.Conflict, "TEAM_SKILL_UNAVAILABLE");
    const reference = { source, title, version, entryId, projectId };
    if (!context || text.length + context.text.length + 2 > 20000)
      return { text, references: [reference] };
    return {
      text: `${text}\n\n${context.text}`,
      references: [reference, ...context.references.filter((ref) => ref.entryId !== entryId)],
    };
  }

  private manage<T>(
    actor: TeamActor,
    operation: (
      knowledge: ProjectKnowledgeService,
      roomId: string,
      record: RoomRecord,
    ) => Promise<T>,
    action: "knowledge" | "plan" | "approve" = "knowledge",
  ) {
    return this.business
      .transaction(async () => {
        if (actor.deviceId) {
          throw new AppError(ErrorCode.Forbidden, "Manage team knowledge from a browser session");
        }
        const record = await this.authorize(actor, action);
        return operation(this.forRoom(record.id), record.id, record);
      })
      .immediate();
  }

  private forRoom(roomId: string) {
    // The server resolves the room before opening a collection, independently of local projects.
    const transaction = <T>(action: () => Promise<T>) =>
      this.business.transaction(action).immediate();
    return new ProjectKnowledgeService(
      async (projectId) => {
        if (projectId !== roomId) throw new AppError(ErrorCode.NotFound, "Team project not found");
      },
      this.documents(`team_knowledge:${roomId}`),
      { transaction },
      this.documents(`team_knowledge_conflicts:${roomId}`),
    );
  }
}
