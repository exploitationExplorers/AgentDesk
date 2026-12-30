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
  type TeamSopChatReceipt,
  type TeamTask,
} from "@agentdesk/shared";
import type { Db } from "../db/client";
import { businessDatabase, type BusinessDatabase } from "../db/business-database";
import { sqliteDocuments } from "./storage/async-documents";
import type { AsyncDocumentRepository, TaskPersistence } from "./storage/async-ports";
import { TeamAccountSessions } from "./team-account-sessions";
import { TeamAgentConnections, currentConnection } from "./team-agent-connections";
import { TeamChatInbox } from "./team-chat-inbox";
import { reconcileWorkflows } from "./team-chat-workflow";
import { authenticateTeamCredential, isCurrentTeamCredential } from "./team-credential";
import { appendTeamMessage } from "./team-discussion";
import { TeamDispatch } from "./team-dispatch";
import { TeamExecutionHistory } from "./team-execution-history";
import type { ImportConnector } from "./team-import-connector";
import { TeamImports } from "./team-imports";
import type { TeamImageConnectorRegistry } from "./team-image-connector";
import { knowledgeAccess, TeamKnowledge } from "./team-knowledge";
import { TeamSopStore } from "./team-sop-store";
import { TeamMembership } from "./team-membership";
import type { TeamMemoryIndex } from "./team-memory-index";
import { TeamMobileDevices, type TeamCredential } from "./team-mobile-devices";
import type { TeamOperations } from "./team-operations";
import type { TeamOrderConnectorRegistry } from "./team-order-connector";
import { ProjectTodos } from "./team-project-todos";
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
  readonly sop: TeamSopStore;
  readonly accountSessions: TeamAccountSessions;
  readonly dispatch: TeamDispatch;
  readonly chat: TeamChatInbox;
  readonly connections: TeamAgentConnections;
  readonly todos: ProjectTodos;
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
    const documents = <T extends { id: string }>(name: string) =>
      persistence?.documents<T>(name) ?? sqliteDocuments<T>(db, name);
    this.records = documents("team_rooms");
    this.credentials = documents("team_credentials");
    this.dispatch = new TeamDispatch(this, this.business, documents("team_dispatch"));
    this.accountSessions = new TeamAccountSessions(
      this.business,
      this.records,
      this.credentials,
      documents,
    );
    this.projectSetup = new TeamProjectSetup(
      this.business,
      this.records,
      this.credentials,
      documents("team_project_setup"),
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
    const access = (actor: TeamActor, owner?: boolean) => this.access(actor, owner);
    const wakeChat = (id: string) => this.business.afterCommit(() => this.chat.notify(id));
    const put = async (record: RoomRecord) => {
      await this.records.put(record);
    };
    const audit = async (
      record: RoomRecord,
      content: string,
      ref?: string | TeamSopChatReceipt,
    ) => {
      const replyToId = typeof ref === "string" ? ref : undefined;
      const owner = record.room.ownerId;
      const message = appendTeamMessage(record, "system", owner, content, { replyToId });
      if (typeof ref === "object") message.sopReceipt = ref;
      await put(record);
      wakeChat(record.id);
    };
    this.sop = new TeamSopStore(this.business, documents("team_automations"), access, audit);
    this.execution = new TeamExecutionHistory(documents("team_execution"));
    const auth = knowledgeAccess(access);
    this.knowledge = new TeamKnowledge(this.business, documents, auth, wakeChat, memoryIndex);
    this.todos = new ProjectTodos(this.business, documents, access, this.sop, this.knowledge);
    this.chat = new TeamChatInbox(this.business, access, put, this.knowledge);
    this.connections = new TeamAgentConnections(
      this.business,
      this.credentials,
      access,
      audit,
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
    this.operations = createRoomOperations(this.sop, {
      resolveSkill: (roomId, pin) => this.knowledge.skill(roomId, pin),
      business: this.business,
      history: documents("team_operations"),
      imageConnector,
      orderConnector,
      access,
      audit,
      put,
      notify: (roomId, id, label) => this.mobileDevices.notifyApproval(roomId, id, label),
    });
    this.membership = new TeamMembership({
      business: this.business,
      records: this.records,
      credentials: this.credentials,
      connections: this.connections,
      invalidateSops: (record) => this.sop.invalidate(record),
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
    if (!(await isCurrentTeamCredential(this.credentials, actor)))
      fail("团队凭证已撤销或过期", ErrorCode.Unauthorized);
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

  async detail(actor: TeamActor, options?: { purpose: "planner" }): Promise<TeamDetail> {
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
          messages: this.chat.visibleMessages(record, actor, options?.purpose),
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
