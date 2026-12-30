import { randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  TeamWorkInput,
  TeamWorkCheck,
  TeamWorkPickup,
  TeamWorkBoard,
  TeamWorkItem,
  TeamWorkKind,
  TeamWorkDecision,
  TeamWorkContent,
  isWorkContent,
} from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { TeamActor } from "./team";
import type { TeamSopStore } from "./team-sop-store";
import { checkConnection, dispatchView, pickupWork } from "./team-work-dispatch";
import { executable, start } from "./team-sop-run";
import type { TeamOperations } from "./team-operations";
import { orderDigest } from "./team-order-connector-config";
import type { OperationHistory } from "./team-operation-history";
import type { OperationAuthorization } from "./team-operation-reads";
import {
  allowed,
  decide,
  deny,
  findEntry,
  invalid,
  live,
  mayPrepare,
  readyForDelivery,
  stale,
  touch,
  validateRequest,
  visible,
  visibleWorkItems,
  connectionOk,
  type WorkScope,
  type WorkEntry,
} from "./team-work-policy";

type Context = { scope: WorkScope; history: OperationHistory };
export class TeamWorkDesk {
  constructor(
    private readonly business: BusinessDatabase,
    private readonly records: AsyncDocumentRepository<OperationHistory>,
    private readonly authorize: OperationAuthorization,
    private readonly ops: TeamOperations,
    private readonly sop: TeamSopStore,
  ) {}
  private transaction<T>(actor: TeamActor, fn: (ctx: Context) => Promise<T>, write = false) {
    return this.business
      .transaction(async () => {
        const scope = await this.authorize(actor, false, undefined, "plan");
        if (actor.deviceId || !allowed(scope.room, scope.member, "campaign")) deny();
        if (
          actor.kind === "agent" &&
          (!actor.connectionId || !connectionOk(scope.member, actor.connectionId))
        )
          deny();
        const history: OperationHistory = (await this.records.get(actor.roomId)) ?? {
          id: actor.roomId,
          items: [],
        };
        if (history.id !== actor.roomId) deny();
        const result = await fn({ scope, history });
        if (write) await this.records.put(history);
        return result;
      })
      .immediate();
  }
  check(actor: TeamActor, raw: unknown) {
    const input = TeamWorkCheck.parse(raw);
    return this.transaction(
      actor,
      async ({ scope, history }) => checkConnection(actor, scope, history, input),
      true,
    );
  }
  pickup(actor: TeamActor, raw: unknown) {
    const input = TeamWorkPickup.parse(raw);
    return this.transaction(
      actor,
      async ({ scope, history }) => pickupWork(actor, scope, history, input),
      true,
    );
  }
  list(actor: TeamActor, dispatch = false) {
    return this.transaction(actor, async ({ scope, history }) => {
      if (dispatch && actor.kind !== "human") deny();
      const kinds = TeamWorkKind.options.filter((k) => allowed(scope.room, scope.member, k));
      const caps = await this.ops.list(actor);
      const connector = caps.orderConnectors?.find(
        (c) => c.environment === "test" && c.enabled && c.brandRank,
      );
      const sop = kinds.includes("inspection")
        ? await this.sop.storage.get(actor.roomId)
        : undefined;
      return TeamWorkBoard.parse({
        roomId: actor.roomId,
        memberId: actor.memberId,
        allowed: kinds,
        connections:
          actor.kind === "agent"
            ? []
            : (scope.member.connections ?? [])
                .filter((c) => connectionOk(scope.member, c.id))
                .map(({ id, name }) => ({ id, name })),
        rank: !connector
          ? "unavailable"
          : connector.writable || connector.rankTrial
            ? "ready"
            : "preview",
        image: !!caps.imageConnector,
        playbooks:
          actor.kind === "agent"
            ? []
            : (sop?.playbooks ?? [])
                .filter((b) => b.roomId === actor.roomId && b.enabled && executable(b))
                .map(({ id, title }) => ({ id, title })),
        items: visibleWorkItems(actor, scope, history, sop?.runs),
        ...(dispatch ? { dispatch: dispatchView(actor, scope, history) } : {}),
      });
    });
  }
  content(actor: TeamActor, id: string, revision: number) {
    return this.transaction(actor, async ({ scope, history }) => {
      if (actor.kind !== "human") deny();
      const entry = findEntry(actor, scope, history, id);
      const { item } = entry;
      if (!isWorkContent(item.job) || !live(scope, entry)) deny();
      if (!item.draft || item.revision !== revision || item.status === "cancelled") stale();
      return TeamWorkContent.parse({
        ...(entry.editions ?? { version: 1, previous: [] }),
        workId: id,
        roomId: item.roomId,
        viewerId: actor.memberId,
        revision,
        status: item.status,
        draft: item.draft,
        ready: readyForDelivery(item),
      });
    });
  }
  create(actor: TeamActor, raw: unknown) {
    const input = TeamWorkInput.parse(raw);
    return this.transaction(
      actor,
      async ({ scope, history }) => {
        if (!allowed(scope.room, scope.member, input.job.kind)) deny();
        validateRequest(input, actor, scope.member);
        const key = orderDigest(actor.memberId, actor.connectionId ?? "human", input.requestId);
        const digest = orderDigest(JSON.stringify(input));
        const entries = (history.work ??= []);
        const old = entries.find((e) => e.key === key);
        if (old) {
          if (old.digest !== digest)
            throw new AppError(ErrorCode.IdempotencyConflict, "TEAM_WORK_CHANGED");
          if (!visible(actor, scope, old.item) || !live(scope, old)) deny();
          return TeamWorkItem.parse(old.item);
        }
        if (
          entries.length >= 200 ||
          entries.filter(
            (e) =>
              e.item.memberId === actor.memberId &&
              ["review", "requested", "returned"].includes(e.item.status),
          ).length >= 30
        )
          throw new AppError(ErrorCode.Conflict, "TEAM_WORK_LIMIT");
        const now = new Date().toISOString();
        const item = TeamWorkItem.parse({
          id: randomUUID(),
          roomId: actor.roomId,
          memberId: actor.memberId,
          connectionId: actor.connectionId ?? input.assignTo,
          origin: actor.kind,
          job: input.job,
          draft: input.draft,
          status: input.draft ? "review" : "requested",
          revision: 1,
          createdAt: now,
          updatedAt: now,
        });
        entries.unshift({
          item,
          key,
          digest,
          policy: scope.room.access?.revision ?? 0,
          editions: input.draft ? { version: 1, source: actor.kind, previous: [] } : undefined,
        });
        return item;
      },
      true,
    );
  }
  async act(actor: TeamActor, id: string, raw: unknown) {
    const d = TeamWorkDecision.parse(raw);
    if (d.action === "prepare") return this.prepare(actor, id, d);
    const key = orderDigest(actor.memberId, actor.connectionId ?? "human", JSON.stringify(d));
    return this.transaction(
      actor,
      async ({ scope, history }) => {
        const entry = findEntry(actor, scope, history, id);
        if (entry.last === key && d.action !== "cancel" && !live(scope, entry)) deny();
        if (entry.last !== key) {
          decide(actor, scope, entry, d);
          entry.pickup = undefined;
          entry.last = key;
        }
        return TeamWorkItem.parse(
          live(scope, entry) ? entry.item : { ...entry.item, draft: undefined, reason: undefined },
        );
      },
      true,
    );
  }
  private async inspect(actor: TeamActor, entry: WorkEntry, playbookId?: string) {
    if (!playbookId) invalid();
    const run = await this.sop.transact(actor, this.sop.storage, ({ state, me, changed }) => {
      const book = state.playbooks.find(
        (b) => b.id === playbookId && b.roomId === actor.roomId && b.enabled && executable(b),
      );
      if (!book) stale();
      const run = start(state, book, me);
      changed.add(run);
      return run;
    });
    entry.item.runId = run.id;
    touch(entry.item, "linked");
  }
  private async prepare(
    actor: TeamActor,
    id: string,
    d: Extract<TeamWorkDecision, { action: "prepare" }>,
  ) {
    const { revision } = d;
    const item = await this.transaction(actor, async ({ scope, history }) => {
      const entry = findEntry(actor, scope, history, id);
      if (actor.kind !== "human" || actor.memberId !== entry.item.memberId) deny();
      const previous = entry.item;
      const key = orderDigest(JSON.stringify(d));
      if (
        previous.status === "linked" &&
        previous.revision === revision + 1 &&
        (!previous.runId || entry.last === key)
      )
        return previous;
      mayPrepare(actor, scope, entry, revision);
      if (previous.job.kind === "inspection") {
        await this.inspect(actor, entry, d.playbookId);
        entry.last = key;
        await this.records.put(history);
      } else if (d.playbookId) invalid();
      return previous;
    });
    if (item.status === "linked") return TeamWorkItem.parse(item);
    const job = item.job;
    const requestId = randomUUID();
    // No network I/O under the database lock. The operation service rechecks the handoff on commit.
    if (job.kind === "rank") {
      const order = await this.ops.previewRank(actor, { instruction: job.instruction });
      if (!order.rank) stale();
      await this.ops.request(
        actor,
        {
          requestId,
          tool: "record.order.update",
          environment: "test",
          targetId: order.target.id,
          anchorId: order.anchor.id,
          placement: order.placement,
          rank: order.rank,
        },
        { id, revision },
      );
    } else if (job.kind === "image") {
      await this.ops.request(
        actor,
        { requestId, tool: "record.image.update", targetId: job.targetId, value: job.value },
        { id, revision },
      );
    } else invalid();
    return this.transaction(actor, async ({ scope, history }) =>
      TeamWorkItem.parse(findEntry(actor, scope, history, id).item),
    );
  }
}
