import { currentConnection, refreshMember } from "./team-agent-connections";
import legacy from "./team-operation-legacy-messages.json";
import { randomUUID } from "node:crypto";
import { AppError, ErrorCode, type TeamMember } from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { TeamActor, RoomRecord } from "./team-room-record";
import type { TeamImageConnectorRegistry } from "./team-image-connector";
import type { TeamOrderConnectorRegistry } from "./team-order-connector";
import type { VerificationHooks } from "./team-operation-reads";
import type { OperationHistory } from "./team-operation-history";
import { operationHandoffEvidence } from "./team-operation-handoff";
import { TeamOperations } from "./team-operations";
import { isSopAnswer } from "./team-sop-recall";
import { requireCapability, appendOperationReceipt } from "./team-access";
import type { TeamSopStore } from "./team-sop-store";
interface RoomOperations {
  resolveSkill: VerificationHooks["resolveSkill"];
  business: BusinessDatabase;
  history: AsyncDocumentRepository<OperationHistory>;
  imageConnector?: TeamImageConnectorRegistry;
  orderConnector?: TeamOrderConnectorRegistry;
  access: (actor: TeamActor, owner?: boolean) => Promise<{ record: RoomRecord; me: TeamMember }>;
  audit: (record: RoomRecord, content: string) => Promise<void>;
  put: (record: RoomRecord) => Promise<void>;
  notify: (roomId: string, id: string, label: string) => Promise<void>;
}
export function createRoomOperations(
  sop: TeamSopStore,
  {
    business,
    resolveSkill,
    history,
    access,
    audit,
    put,
    notify,
    imageConnector,
    orderConnector,
  }: RoomOperations,
) {
  return new TeamOperations(
    sop,
    business,
    history,
    async (actor, owner, sourceMessageId, capability, requesterId) => {
      const { record, me } = await access(actor, owner);
      if (capability) requireCapability(record, requesterId ?? actor.memberId, capability);
      if (
        sourceMessageId &&
        !record.messages.some(
          (message) =>
            message.id === sourceMessageId &&
            message.authorKind !== "system" &&
            !isSopAnswer(record, message),
        )
      )
        throw new AppError(ErrorCode.BadRequest, legacy.foreignSource);
      return { room: record.room, member: me, members: record.members };
    },
    {
      read: async (actor) => {
        const { record } = await access(actor);
        return {
          value: record.room.goal,
          revision: record.goalRevision ?? record.room.createdAt,
        };
      },
      apply: async (actor, value) => {
        const { record } = await access(actor, true);
        record.room.goal = value;
        record.goalRevision = randomUUID();
        await audit(record, legacy.goalUpdated);
      },
    },
    async (actor, taskId) => {
      const { record } = await access(actor);
      return operationHandoffEvidence(record.tasks, taskId);
    },
    {
      resolveSkill,
      heartbeat: async (actor) => {
        const { record, me } = await access(actor);
        // Observers do not advertise a code repository or claim development work.
        currentConnection(me, actor).workerSeenAt = new Date().toISOString();
        refreshMember(me);
        await put(record);
      },
      receipt: async (actor, operation, sourceId, check) => {
        const { record } = await access(actor);
        appendOperationReceipt(record, operation, actor.memberId, sourceId, check);
        await put(record);
      },
    },
    imageConnector,
    notify,
    orderConnector,
  );
}
