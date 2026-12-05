import { AppError, ErrorCode, type TeamTask, type TeamTaskKnowledge } from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import { ProjectKnowledgeService } from "./project-knowledge";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { TeamActor } from "./team";

export class TeamKnowledge {
  constructor(
    private readonly business: BusinessDatabase,
    private readonly documents: <T extends { id: string }>(
      name: string,
    ) => AsyncDocumentRepository<T>,
    private readonly authorizeOwner: (actor: TeamActor) => Promise<string>,
  ) {}

  list(actor: TeamActor) {
    return this.manage(actor, (knowledge, roomId) => knowledge.list(roomId));
  }

  create(actor: TeamActor, input: unknown) {
    return this.manage(actor, (knowledge, roomId) => knowledge.create(roomId, input));
  }

  revise(actor: TeamActor, entryId: string, input: unknown) {
    return this.manage(actor, (knowledge, roomId) => knowledge.revise(roomId, entryId, input));
  }

  approve(actor: TeamActor, entryId: string, input: unknown) {
    return this.manage(actor, (knowledge, roomId) => knowledge.approve(roomId, entryId, input));
  }

  async contextForTask(roomId: string, task: TeamTask): Promise<TeamTaskKnowledge | null> {
    if (task.kind !== "develop") return null;
    const query = [task.title, task.instructions, ...task.acceptance].join("\n");
    return (await this.forRoom(roomId).contextForQuery(roomId, query)) ?? null;
  }

  private manage<T>(
    actor: TeamActor,
    operation: (knowledge: ProjectKnowledgeService, roomId: string) => Promise<T>,
  ) {
    return this.business
      .transaction(async () => {
        if (actor.deviceId) {
          throw new AppError(ErrorCode.Forbidden, "Manage team knowledge from a browser session");
        }
        const roomId = await this.authorizeOwner(actor);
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
