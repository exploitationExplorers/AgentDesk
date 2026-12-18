import {
  isTeamSkillSource,
  approvedTeamSkills,
  type TeamSkillPin,
  AppError,
  ErrorCode,
  type TeamTask,
  type TeamTaskKnowledge,
} from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import { formatProjectKnowledgeContext } from "./project-knowledge-context";
import { ProjectKnowledgeService } from "./project-knowledge";
import { fetchTeamOpenApiSummary } from "./team-openapi-fetch";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { TeamActor } from "./team";

export class TeamKnowledge {
  constructor(
    private readonly business: BusinessDatabase,
    private readonly documents: <T extends { id: string }>(
      name: string,
    ) => AsyncDocumentRepository<T>,
    private readonly authorize: (
      actor: TeamActor,
      action: "knowledge" | "plan" | "approve",
    ) => Promise<string>,
  ) {}

  list(actor: TeamActor) {
    return this.manage(actor, (knowledge, roomId) => knowledge.list(roomId));
  }

  contextForCommand(actor: TeamActor, query: string) {
    return this.manage(
      actor,
      (knowledge, roomId) => knowledge.contextForQuery(roomId, query),
      "plan",
    );
  }

  create(actor: TeamActor, input: unknown) {
    return this.manage(actor, (knowledge, roomId) => knowledge.create(roomId, input));
  }

  revise(actor: TeamActor, entryId: string, input: unknown) {
    return this.manage(actor, (knowledge, roomId) => knowledge.revise(roomId, entryId, input));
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
    roomId: string,
    task: TeamTask,
    pin?: TeamSkillPin,
  ): Promise<TeamTaskKnowledge | null> {
    if (task.kind !== "develop") return null;
    const query = [task.title, task.instructions, ...task.acceptance].join("\n");
    const knowledge = this.forRoom(roomId);
    // Only an explicitly pinned Skill may enter a development runner's context.
    const entries = (await knowledge.list(roomId)).filter(
      (entry) =>
        !entry.revisions.some(
          (item) => item.version === entry.approvedVersion && isTeamSkillSource(item.source),
        ),
    );
    const context = formatProjectKnowledgeContext(
      entries,
      query,
      await knowledge.conflicts.list(roomId, entries),
    );
    if (!pin) return context ?? null;
    const { content, source, title, version, entryId, projectId } = await this.skill(roomId, pin);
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
    operation: (knowledge: ProjectKnowledgeService, roomId: string) => Promise<T>,
    action: "knowledge" | "plan" | "approve" = "knowledge",
  ) {
    return this.business
      .transaction(async () => {
        if (actor.deviceId) {
          throw new AppError(ErrorCode.Forbidden, "Manage team knowledge from a browser session");
        }
        const roomId = await this.authorize(actor, action);
        return operation(this.forRoom(roomId), roomId);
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
