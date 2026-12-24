import { randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  TeamCheckSubmission,
  teamCan,
  type TeamMember,
  type TeamRoom,
  type TeamOperation,
  type TeamSurfaceCheck,
} from "@agentdesk/shared";
import type { TeamActor } from "./team";
import type { OperationHistory } from "./team-operation-history";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { BusinessDatabase } from "../db/business-database";
import type { OperationAuthorization, VerificationHooks } from "./team-operation-reads";

const windowMs = 10 * 60_000;
export function scheduleSurfaceChecks(
  operation: TeamOperation,
  room: TeamRoom,
  members: TeamMember[],
  history: OperationHistory,
) {
  if (
    operation.status !== "completed" ||
    operation.preview.order?.environment !== "test" ||
    !operation.execution.orderReadback
  )
    return;
  // A late observation after a restore would compare the new rank to the old preview.
  for (const previous of history.items) {
    if (
      previous.status !== "completed" ||
      previous.preview.order?.environment !== "test" ||
      previous.preview.targetId !== operation.preview.targetId ||
      previous.preview.order.binding !== operation.preview.order.binding
    )
      continue;
    for (const check of previous.execution.surfaceChecks ?? []) {
      if (!check.result && Date.parse(check.expiresAt) > Date.now()) check.superseded = true;
    }
  }
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + windowMs).toISOString();
  const checks: TeamSurfaceCheck[] = [];
  for (const member of members) {
    const mount = member.mount;
    if (
      !member.connectedAt ||
      member.id === operation.execution.memberId ||
      !mount?.active ||
      !mount.skill ||
      mount.surface === "code" ||
      !teamCan(room, member, mount.surface)
    )
      continue;
    checks.push({
      id: randomUUID(),
      memberId: member.id,
      connectedAt: member.connectedAt,
      surface: mount.surface,
      skill: mount.skill,
      createdAt,
      expiresAt,
    });
  }
  if (checks.length) operation.execution.surfaceChecks = checks;
}
function assigned(member: TeamMember, check: TeamSurfaceCheck) {
  return (
    check.memberId === member.id &&
    member.connectedAt === check.connectedAt &&
    member.mount?.active &&
    member.mount.surface === check.surface &&
    member.mount.skill?.entryId === check.skill.entryId &&
    member.mount.skill.version === check.skill.version
  );
}
export class TeamSurfaceChecks {
  constructor(
    private readonly business: BusinessDatabase,
    private readonly history: AsyncDocumentRepository<OperationHistory>,
    private readonly authorize: OperationAuthorization,
    private readonly hooks: VerificationHooks,
  ) {}
  private async access(actor: TeamActor) {
    const { room, member } = await this.authorize(actor, false);
    const surface = member.mount?.surface;
    if (
      actor.kind !== "agent" ||
      !actor.connectionId ||
      member.connections?.[0]?.id !== actor.connectionId ||
      !surface ||
      surface === "code" ||
      !member.mount?.active ||
      !member.mount.skill ||
      !teamCan(room, member, surface)
    )
      throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
    await this.hooks.resolveSkill(room.id, member.mount.skill);
    return member;
  }
  next(actor: TeamActor) {
    return this.business
      .transaction(async () => {
        const member = await this.access(actor);
        await this.hooks.heartbeat(actor);
        const history = await this.history.get(actor.roomId);
        for (const operation of history?.items ?? []) {
          if (operation.status !== "completed" || operation.preview.order?.environment !== "test")
            continue;
          const check = operation.execution.surfaceChecks?.find(
            (item) =>
              assigned(member, item) &&
              !item.result &&
              !item.superseded &&
              Date.parse(item.expiresAt) > Date.now(),
          );
          if (!check) continue;
          return {
            id: check.id,
            roomId: actor.roomId,
            operationId: operation.id,
            targetId: operation.preview.targetId,
            environment: "test",
            surface: check.surface,
            skill: check.skill,
            createdAt: check.createdAt,
            expiresAt: check.expiresAt,
          };
        }
        return null;
      })
      .immediate();
  }
  submit(actor: TeamActor, raw: unknown) {
    const { id, operationId, surface, ...result } = TeamCheckSubmission.parse(raw);
    return this.business
      .transaction(async () => {
        const member = await this.access(actor);
        const history = await this.history.get(actor.roomId);
        const operation = history?.items.find((item) => item.id === operationId);
        if (
          !history ||
          operation?.status !== "completed" ||
          operation.preview.order?.environment !== "test"
        )
          throw new AppError(ErrorCode.NotFound, "TEAM_CHECK_MISSING");
        const check = operation.execution.surfaceChecks?.find(
          (item) => item.id === id && surface === item.surface && assigned(member, item),
        );
        if (!check) throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
        const observed = Date.parse(result.observedAt);
        if (check.result) {
          if (
            check.result.position === result.position &&
            check.result.observedAt === result.observedAt &&
            check.result.evidenceSha256 === result.evidenceSha256
          )
            return check.result;
          throw new AppError(ErrorCode.Conflict, "TEAM_CHECK_RECORDED");
        }
        if (
          check.superseded ||
          Date.now() >= Date.parse(check.expiresAt) ||
          observed < Date.parse(check.createdAt) ||
          observed > Date.now() + 5000
        )
          throw new AppError(ErrorCode.Conflict, "TEAM_CHECK_EXPIRED");
        check.result = {
          ...result,
          matches: result.position === operation.preview.order.afterPosition,
        };
        await this.history.put(history);
        const source =
          operation.sourceMessageId ??
          history.items.find((item) => item.id === operation.preview.restoresOperationId)
            ?.sourceMessageId;
        if (source) await this.hooks.receipt(actor, operation, source, check);
        return check.result;
      })
      .immediate();
  }
}
