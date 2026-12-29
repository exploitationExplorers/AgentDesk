import { TeamGovernance } from "./team-governance";
import { TeamMemoryLedger } from "./team-memory-ledger";
import { invalidateReviews } from "./team-memory-reviews";
import { TeamAtlasService } from "./team-atlas";
import { commandView, rankCommand, type Environment } from "./team-command-memory";
import { ExperienceChanges, reservedExperience } from "./team-experience-change";
import { recordExperienceUses } from "./team-experience-impact";
import { chatRecallAccess, type RecallTransaction } from "./team-chat-recall";
import {
  approvedTeamSkills,
  TeamExperienceQuery,
  ProjectKnowledgeInput,
  ProjectKnowledgeUpdate,
  teamExperienceSourcePrefix,
  TeamDeliveryHistoryQuery,
  TeamMemoryGraphQuery,
  TeamMemoryGraphRequest,
  type TeamSkillPin,
  AppError,
  ErrorCode,
  TeamRecallChange,
} from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import { TeamDeliveryArchive } from "./team-delivery-history";
import { historicalTeamMemory } from "./team-memory-history";
import { projectTeamMemoryGraph } from "./team-memory-graph";
import { TeamReminders } from "./team-reminders";
import { memoryTimeline } from "./team-memory-timeline";
import { TeamExperience, type StoredDecision } from "./team-experience";
import { reviewedMemory } from "./team-memory";
import type { TeamMemoryIndex } from "./team-memory-index";
import { roomKnowledge, sopEntry, sopReader, type TeamDocuments } from "./team-knowledge-store";
import { SopLessons } from "./team-sop-lesson";
import type { ProjectKnowledgeService } from "./project-knowledge";
import { fetchTeamOpenApiSummary } from "./team-openapi-fetch";
import type { TeamActor, RoomRecord } from "./team-room-record";
import { requireCapability, type knowledgeAccess } from "./team-access";
import { readTaskKnowledge, type AuthorizeTaskContext } from "./team-task-context";
import { activeRecall, changeRecall, checkPins, recallSettings } from "./team-recall";

export { knowledgeAccess } from "./team-access";

export class TeamKnowledge {
  readonly governance: TeamGovernance;
  readonly ledger: TeamMemoryLedger;
  readonly atlas: TeamAtlasService;
  constructor(
    private readonly business: BusinessDatabase,
    private readonly documents: TeamDocuments,
    private readonly authorize: ReturnType<typeof knowledgeAccess>,
    private readonly wakeChat: (roomId: string) => void,
    readonly index?: TeamMemoryIndex,
  ) {
    this.atlas = new TeamAtlasService(business, documents, authorize);
    this.ledger = new TeamMemoryLedger(business, documents, authorize, this.atlas, index);
    this.governance = new TeamGovernance(this.ledger, documents, authorize, index);
  }

  list(actor: TeamActor) {
    return this.manage(actor, (knowledge, roomId) => knowledge.list(roomId), "memory");
  }

  // Called inside the chat transaction after checking both members and the pinned connection.
  async reviewedForChat(roomId: string) {
    const { eligible } = await reviewedMemory(this.forRoom(roomId), roomId);
    return eligible.concat(await this.atlas.briefs(roomId));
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

  timeline(actor: TeamActor, taskId: string, raw: unknown) {
    const query = TeamMemoryGraphQuery.parse(raw);
    return this.manage(
      actor,
      async (knowledge, roomId, record) => {
        requireCapability(record, actor.memberId, "knowledge");
        const decisions = this.documents<StoredDecision>("team_experience:" + roomId);
        return memoryTimeline(
          record,
          taskId,
          query,
          this.deliveryArchive(roomId),
          knowledge,
          await decisions.get(taskId),
        );
      },
      "approve",
    );
  }

  async graph(actor: TeamActor, input: unknown) {
    const query = TeamMemoryGraphRequest.parse(input);
    const { roomId, reviewed, tasks, history } = await this.manage(
      actor,
      async (knowledge, roomId, record) => ({
        roomId,
        reviewed: query.asOf
          ? await historicalTeamMemory(knowledge, roomId, query.environment, query.asOf)
          : await reviewedMemory(knowledge, roomId, query.environment),
        tasks: record.tasks,
        history: query.asOf ? await this.deliveryArchive(roomId).approved(query) : [],
      }),
      "memory",
    );
    return projectTeamMemoryGraph(roomId, query, reviewed, tasks, history);
  }

  commandSources(actor: TeamActor, environment?: Environment, policy?: number) {
    const read = (store: ProjectKnowledgeService, _: string, record: RoomRecord) =>
      commandView(this.atlas, record, actor, store, environment, policy);
    return this.manage(actor, read, "plan");
  }
  contextForCommand(
    actor: TeamActor,
    query: string,
    previous?: string,
    environment?: Environment,
    signal?: AbortSignal,
    policy?: number,
  ) {
    const read = () => this.commandSources(actor, environment, policy);
    return rankCommand(read, this.index, actor.roomId, query, previous, signal);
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

  chatRecall(actor: TeamActor) {
    const run: RecallTransaction = (op) => this.manage(actor, op, "memory");
    return chatRecallAccess(actor, this.documents, run, this.wakeChat);
  }

  invalidateReviews(room: RoomRecord) {
    return invalidateReviews(room, this.documents);
  }
  changes(actor: TeamActor, raw?: unknown) {
    return this.manage(
      actor,
      (store, _, room) =>
        new ExperienceChanges(room, store, this.documents, this.wakeChat).access(actor, raw),
      "memory",
    );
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
      const original = (await knowledge.list(roomId)).find((item) => item.id === entryId);
      if (reservedExperience(original) || draft.source.startsWith(teamExperienceSourcePrefix))
        throw new AppError(ErrorCode.BadRequest, "TEAM_EXPERIENCE_RESERVED");
      return knowledge.revise(roomId, entryId, draft);
    });
  }

  approve(actor: TeamActor, entryId: string, input: unknown) {
    return this.manage(
      actor,
      async (knowledge, roomId) => {
        if (reservedExperience((await knowledge.list(roomId)).find((item) => item.id === entryId)))
          throw new AppError(ErrorCode.Conflict, "TEAM_EXPERIENCE_RESERVED");
        return knowledge.approve(roomId, entryId, input);
      },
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

  contextForTask(authorize: AuthorizeTaskContext) {
    return readTaskKnowledge(
      this.business,
      authorize,
      (id) => this.forRoom(id),
      async (record, task) => {
        await recordExperienceUses(
          this.documents("team_experience_uses:" + record.id),
          record,
          task,
        );
        await this.documents<RoomRecord>("team_rooms").put(record);
      },
      this,
      this.index,
    );
  }

  recallSettings(actor: TeamActor, raw?: unknown) {
    return this.manage(
      actor,
      async (knowledge, id, record) => {
        if (raw !== undefined) {
          if (changeRecall(record, TeamRecallChange.parse(raw))) this.wakeChat(id);
          await this.documents<RoomRecord>("team_rooms").put(record);
        }
        const { eligible } = await reviewedMemory(knowledge, id, "development");
        return recallSettings(record, eligible);
      },
      "approve",
    );
  }

  async verifyRecall(record: RoomRecord, task: RoomRecord["tasks"][number]) {
    const run = activeRecall(record, task);
    if (run?.pins.length)
      checkPins(
        run,
        (await reviewedMemory(this.forRoom(record.id), record.id, "development")).eligible,
      );
    return !!run;
  }

  private manage<T>(
    actor: TeamActor,
    operation: (
      knowledge: ProjectKnowledgeService,
      roomId: string,
      record: RoomRecord,
    ) => Promise<T>,
    action: "knowledge" | "plan" | "approve" | "memory" = "knowledge",
  ) {
    return this.business
      .transaction(async () => {
        if (actor.deviceId) {
          throw new AppError(ErrorCode.Forbidden, "Manage team knowledge from a browser session");
        }
        const record = await this.authorize(actor, action === "memory" ? "knowledge" : action);
        const withSop = action === "memory" && sopReader(record, actor);
        return operation(this.forRoom(record.id, withSop), record.id, record);
      })
      .immediate();
  }

  private forRoom(id: string, includeSop = false) {
    return roomKnowledge(this.business, this.documents, id, includeSop, this.index);
  }
  sopLessons(id: string) {
    return new SopLessons(this.forRoom(id, true), this.documents("team_sop_decisions:" + id));
  }
  async sopMaterials(id: string) {
    const { eligible } = await reviewedMemory(this.forRoom(id, true), id, "development");
    return eligible.filter(sopEntry);
  }
}
