import type Database from "better-sqlite3";
import {
  AppError,
  ErrorCode,
  TeamMessageInput,
  TeamTaskFollowUpInput,
  type TeamClaim,
  type TeamDetail,
  type TeamExecutionPage,
  type TeamMember,
  type TeamSession,
  type TeamTask,
} from "@agentdesk/shared";
import type { Db } from "../db/client";
import { businessDatabase, type BusinessDatabase } from "../db/business-database";
import { sqliteDocuments } from "./storage/async-documents";
import type { AsyncDocumentRepository, TaskPersistence } from "./storage/async-ports";
import { TeamAgentConnections, currentConnection } from "./team-agent-connections";
import { TeamChatInbox } from "./team-chat-inbox";
import { reconcileWorkflows } from "./team-chat-workflow";
import { authenticateTeamCredential } from "./team-credential";
import { appendTeamMessage } from "./team-discussion";
import { TeamExecutionHistory } from "./team-execution-history";
import type { ImportConnector } from "./team-import-connector";
import { TeamImports } from "./team-imports";
import type { TeamImageConnectorRegistry } from "./team-image-connector";
import { knowledgeAccess, TeamKnowledge } from "./team-knowledge";
import { TeamMembership } from "./team-membership";
import type { TeamMemoryIndex } from "./team-memory-index";
import { TeamMobileDevices, type TeamCredential } from "./team-mobile-devices";
import type { TeamOperations } from "./team-operations";
import type { TeamOrderConnectorRegistry } from "./team-order-connector";
import { TeamProjectSetup } from "./team-project-setup";
import { createRoomOperations } from "./team-room-operations";
import type { RoomRecord, TeamActor } from "./team-room-record";
import { expireTaskLeases, runnerTask } from "./team-task-lease";
import { publicTeamTask, TeamTaskService } from "./team-task-service";

export type { TeamActor } from "./team-room-record";

function fail(message: string, code: ErrorCode = ErrorCode.Conflict): never {
  throw new AppError(code, message);
}

/** 不包含模型服务、文件读取或命令执行能力；团队凭证与个人模型凭据完全分离。 */
export class TeamService {
  private readonly business: BusinessDatabase;
  private readonly records: AsyncDocumentRepository<RoomRecord>;
  private readonly credentials: AsyncDocumentRepository<TeamCredential>;
  private readonly execution: TeamExecutionHistory;
  private readonly membership: TeamMembership;
  private readonly taskService: TeamTaskService;
  readonly chat: TeamChatInbox;
  readonly connections: TeamAgentConnections;
  readonly projectSetup: TeamProjectSetup;
  readonly mobileDevices: TeamMobileDevices;
  readonly operations: TeamOperations;
  readonly imports: TeamImports;
  readonly knowledge: TeamKnowledge;

  constructor(
    db: Db,
    persistence?: Pick<TaskPersistence, "business" | "documents">,
    imageConnector?: TeamImageConnectorRegistry,
    orderConnector?: TeamOrderConnectorRegistry,
    imports = new Map<string, ImportConnector>(),
    memoryIndex?: TeamMemoryIndex,
  ) {
    this.business =
      persistence?.business ??
      businessDatabase((db as Db & { $client: Database.Database }).$client);
    this.records =
      persistence?.documents<RoomRecord>("team_rooms") ?? sqliteDocuments(db, "team_rooms");
    this.credentials =
      persistence?.documents<TeamCredential>("team_credentials") ??
      sqliteDocuments(db, "team_credentials");
    this.projectSetup = new TeamProjectSetup(
      this.business,
      this.records,
      this.credentials,
      persistence?.documents("team_project_setup") ?? sqliteDocuments(db, "team_project_setup"),
    );
    this.imports = new TeamImports(
      (actor, change) =>
        this.business
          .transaction(async () => {
            const { record } = await this.access(actor);
            const previous = record.latestImport?.revision;
            const result = change(record);
            if (previous !== record.latestImport?.revision) await this.records.put(record);
            return result;
          })
          .immediate(),
      imports,
    );
    this.execution = new TeamExecutionHistory(
      persistence?.documents("team_execution") ?? sqliteDocuments(db, "team_execution"),
    );
    this.knowledge = new TeamKnowledge(
      this.business,
      (name) => persistence?.documents(name) ?? sqliteDocuments(db, name),
      knowledgeAccess((actor, owner) => this.access(actor, owner)),
      memoryIndex,
    );
    this.chat = new TeamChatInbox(
      this.business,
      (actor) => this.access(actor),
      (record) => this.records.put(record),
      this.knowledge,
    );
    this.connections = new TeamAgentConnections(
      this.business,
      this.credentials,
      (actor) => this.access(actor),
      (record, text) => this.audit(record, text),
      (roomId, credentialId) => this.execution.notifyCredentialRevoked(roomId, credentialId),
    );
    this.mobileDevices = new TeamMobileDevices(
      this.business,
      this.credentials,
      async (actor, owner) => {
        const { record, me } = await this.access(actor, owner);
        return { room: record.room, member: me };
      },
      (roomId, credentialId) => this.execution.notifyCredentialRevoked(roomId, credentialId),
    );
    this.operations = createRoomOperations({
      resolveSkill: (roomId, pin) => this.knowledge.skill(roomId, pin),
      business: this.business,
      history: persistence?.documents("team_operations") ?? sqliteDocuments(db, "team_operations"),
      imageConnector,
      orderConnector,
      access: (actor, owner) => this.access(actor, owner),
      audit: (record, content) => this.audit(record, content),
      put: async (record) => {
        await this.records.put(record);
      },
      notify: (roomId, id, label) => this.mobileDevices.notifyApproval(roomId, id, label),
    });
    const access = (actor: TeamActor, owner?: boolean) => this.access(actor, owner);
    const audit = (record: RoomRecord, content: string, replyToId?: string) =>
      this.audit(record, content, replyToId);
    this.membership = new TeamMembership({
      business: this.business,
      records: this.records,
      credentials: this.credentials,
      connections: this.connections,
      knowledge: this.knowledge,
      execution: this.execution,
      access,
      audit,
    });
    this.taskService = new TeamTaskService({
      business: this.business,
      records: this.records,
      execution: this.execution,
      knowledge: this.knowledge,
      notifyChat: (roomId) => this.chat.notify(roomId),
      access,
      audit,
    });
  }

  authenticate(token: string) {
    return authenticateTeamCredential(this.credentials, this.records, token);
  }

  private async access(
    actor: TeamActor,
    owner = false,
  ): Promise<{ record: RoomRecord; me: TeamMember }> {
    if (actor.credentialId) {
      const credential = await this.credentials.get(actor.credentialId);
      if (
        !credential ||
        credential.expiresAt <= Date.now() ||
        credential.roomId !== actor.roomId ||
        credential.memberId !== actor.memberId ||
        (credential.kind === "agent" &&
          (credential.connectionId ?? credential.memberId) !== actor.connectionId)
      )
        fail("团队凭证已撤销或过期", ErrorCode.Unauthorized);
    }
    const record = await this.records.get(actor.roomId);
    const me = record?.members.find((member) => member.id === actor.memberId && !member.revoked);
    if (!record || !me) fail("无权访问此项目", ErrorCode.Forbidden);
    if (owner && (me.role !== "owner" || actor.kind !== "human"))
      fail("只有项目负责人本人可以操作", ErrorCode.Forbidden);
    await this.connections.normalize(record);
    reconcileWorkflows(record);
    if (actor.kind === "agent" && actor.credentialId) currentConnection(me, actor);
    expireTaskLeases(record.tasks, Date.now());
    return { record, me };
  }

  private async audit(record: RoomRecord, content: string, replyToId?: string) {
    appendTeamMessage(record, "system", record.room.ownerId, content, { replyToId });
    await this.records.put(record);
    this.business.afterCommit(() => this.chat.notify(record.id));
  }

  create(raw: unknown, signal?: AbortSignal): Promise<TeamSession> {
    return this.projectSetup.create(raw, signal);
  }
  changeAccess(actor: TeamActor, raw: unknown) {
    return this.membership.changeAccess(actor, raw);
  }
  invite(actor: TeamActor) {
    return this.membership.invite(actor);
  }
  revokeInvites(actor: TeamActor) {
    return this.membership.revokeInvites(actor);
  }
  join(raw: unknown): Promise<TeamSession> {
    return this.membership.join(raw);
  }
  pairCode(actor: TeamActor, options: unknown = {}) {
    return this.connections.issue(actor, options);
  }
  pair(raw: unknown) {
    return this.connections.pair(raw);
  }
  revoke(actor: TeamActor, memberId: string, connectionOnly = false) {
    return this.membership.revoke(actor, memberId, connectionOnly);
  }
  addRepository(actor: TeamActor, raw: unknown) {
    return this.membership.addRepository(actor, raw);
  }

  async detail(actor: TeamActor): Promise<TeamDetail> {
    return this.business
      .transaction(async () => {
        const { record, me } = await this.access(actor);
        await this.records.put(record);
        return {
          room: record.room,
          me: actor.deviceId ? { ...me, connections: undefined } : me,
          members: actor.deviceId
            ? record.members.map((member) => ({ ...member, connections: undefined }))
            : record.members,
          messages: actor.deviceId
            ? record.messages.filter((message) => message.taskId)
            : actor.kind === "agent"
              ? record.messages.filter((message) => !message.rule && !message.ruleRootId)
              : record.messages,
          tasks: record.tasks.map(
            actor.kind === "agent" || actor.deviceId ? runnerTask : publicTeamTask,
          ),
        };
      })
      .immediate();
  }

  async message(actor: TeamActor, raw: unknown) {
    return this.chat.post(actor, TeamMessageInput.parse(raw));
  }

  async followUp(actor: TeamActor, taskId: string, raw: unknown) {
    if (actor.kind !== "human") {
      throw new AppError(ErrorCode.Forbidden, "Task follow-ups require a member session");
    }
    const input = TeamTaskFollowUpInput.parse(raw);
    return this.chat.post(actor, { ...input, mentionIds: [] }, taskId);
  }

  executionPage(actor: TeamActor, id: string, after = 0): Promise<TeamExecutionPage> {
    return this.taskService.executionPage(actor, id, after);
  }
  subscribeExecution(
    actor: TeamActor,
    id: string,
    wake: () => void,
    accessChanged: () => void,
  ): () => void {
    return this.taskService.subscribeExecution(actor, id, wake, accessChanged);
  }
  appendExecution(actor: TeamActor, id: string, raw: unknown) {
    return this.taskService.appendExecution(actor, id, raw);
  }
  createTask(actor: TeamActor, raw: unknown): Promise<TeamTask> {
    return this.taskService.createTask(actor, raw);
  }
  confirmTaskPlan(actor: TeamActor, raw: unknown): Promise<TeamTask[]> {
    return this.taskService.confirmTaskPlan(actor, raw);
  }
  claim(actor: TeamActor, raw: unknown = {}): Promise<TeamClaim | null> {
    return this.taskService.claim(actor, raw);
  }
  control(actor: TeamActor, id: string, raw: unknown): Promise<TeamTask> {
    return this.taskService.control(actor, id, raw);
  }
  reassignTask(actor: TeamActor, taskId: string, raw: unknown): Promise<TeamTask> {
    return this.taskService.reassignTask(actor, taskId, raw);
  }
  taskKnowledge(actor: TeamActor, id: string, raw: unknown) {
    return this.taskService.taskKnowledge(actor, id, raw);
  }
  taskMemory(actor: TeamActor, id: string, raw: unknown) {
    return this.taskService.taskMemory(actor, id, raw);
  }
  progress(actor: TeamActor, id: string, raw: unknown) {
    return this.taskService.progress(actor, id, raw);
  }
  block(actor: TeamActor, id: string, raw: unknown) {
    return this.taskService.block(actor, id, raw);
  }
  submit(actor: TeamActor, id: string, raw: unknown) {
    return this.taskService.submit(actor, id, raw);
  }
  review(actor: TeamActor, id: string, raw: unknown) {
    return this.taskService.review(actor, id, raw);
  }
}
