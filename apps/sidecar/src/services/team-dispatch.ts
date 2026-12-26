import { requestRankAssessment } from "./team-rank-assessment";
import { changeBatch, dispatchListener } from "./team-dispatch-batch";
import {
  AppError,
  DispatchAction,
  DispatchBoard,
  DispatchOverview,
  RankReviewBoard,
  ErrorCode,
  teamCan,
  type DispatchRun,
} from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { TeamService, TeamActor } from "./team";
import type { TeamDispatchModel } from "./team-dispatch-model";
import {
  conflict,
  denied,
  projectBoard,
  requireText,
  samePin,
  type DispatchRecord,
  type CloudTarget,
} from "./team-dispatch-board";

type Send = Extract<DispatchAction, { action: "send" }>;
type Context = { record: DispatchRecord; board: DispatchBoard; owner: boolean; policy: number };
const ongoing = (run: DispatchRun) => run.status === "queued" || run.status === "running";
function authorized(board: DispatchBoard, run: DispatchRun) {
  const d = run.destination;
  return (
    d.kind === "cloud" &&
    d.revision === board.revision &&
    d.key === board.cloud?.key &&
    samePin(board.cloud.authorized, run.evidence)
  );
}

export class TeamDispatch {
  constructor(
    private readonly team: TeamService,
    private readonly business: BusinessDatabase,
    private readonly store: AsyncDocumentRepository<DispatchRecord>,
  ) {}

  private access<T>(
    actor: TeamActor,
    model: CloudTarget | undefined,
    fn: (context: Context) => Promise<T>,
  ) {
    if (actor.kind !== "human" || actor.deviceId) denied();
    return this.business
      .transaction(async () => {
        const detail = await this.team.detail(actor);
        const { room, me } = detail;
        if (!teamCan(room, me, "knowledge") || !teamCan(room, me, "plan")) denied();
        const record: DispatchRecord = (await this.store.get(room.id)) ?? {
          id: room.id,
          revision: 0,
          runs: [],
        };
        const entries = await this.team.knowledge.atlas.briefs(room.id);
        const board = projectBoard(record, detail, entries, model);
        return fn({
          record,
          board,
          owner: me.role === "owner",
          policy: room.access?.revision ?? 0,
        });
      })
      .immediate();
  }

  async rankReviews(actor: TeamActor) {
    return this.access(actor, undefined, async ({ board, record, owner }) => {
      if (!owner) denied();
      return RankReviewBoard.parse({ ...board, assessments: record.assessments });
    });
  }

  async read(actor: TeamActor, model: TeamDispatchModel, includeBatches = false) {
    const target = await model.target(actor.roomId);
    return this.access(actor, target?.info, async ({ board, record }) =>
      includeBatches
        ? DispatchOverview.parse({ ...board, batches: record.batches })
        : DispatchBoard.parse(board),
    );
  }

  async change(actor: TeamActor, raw: unknown, model: TeamDispatchModel, signal: AbortSignal) {
    const input = DispatchAction.parse(raw);
    const target = await model.target(actor.roomId);
    const job = await this.access(actor, target?.info, async (ctx) => {
      signal.throwIfAborted();
      const { board, record, owner } = ctx;
      if (input.action === "send") return this.reserve(actor, ctx, input);
      if (input.action === "rankCheck") {
        await requestRankAssessment(this.team, actor, ctx, input);
      } else if (
        input.action === "batch" ||
        input.action === "revise" ||
        input.action === "stopBatch"
      ) {
        await changeBatch(this.team, actor, ctx, input, signal);
      } else if (input.action === "authorize") {
        if (!owner) denied();
        const { grant, revision } = input;
        if (
          revision !== record.revision ||
          (grant &&
            (grant.key !== board.cloud?.key ||
              !board.briefs.some((b) => samePin(b, grant.evidence))))
        )
          conflict();
        record.revision++;
        record.grant = grant ?? undefined;
        for (const run of record.runs)
          if (run.destination.kind === "cloud" && ongoing(run)) run.status = "cancelled";
      } else {
        const run = record.runs.find((r) => r.id === input.id);
        const view = board.runs.find((r) => r.id === input.id);
        if (!run || !view) conflict();
        if (input.action === "review") {
          if (run.requester === actor.memberId) denied();
          if (view.status !== "review" || !view.result || run.review) conflict();
          requireText(input.reason);
          run.status = input.decision === "accept" ? "accepted" : "returned";
          run.review = { by: actor.memberId, at: new Date().toISOString(), reason: input.reason };
        } else {
          if (!owner && run.requester !== actor.memberId) denied();
          if (!ongoing(view)) conflict();
          if (run.destination.kind === "listener")
            await this.team.chat.cancel(actor, {
              messageId: run.messageId,
              connectionId: run.destination.connectionId,
            });
          run.status = "cancelled";
        }
      }
      await this.store.put(record);
    });
    if (job && target) await this.execute(actor, model, target, job, signal);
    return this.read(actor, model);
  }

  private async reserve(actor: TeamActor, { board, record, policy }: Context, input: Send) {
    const { question, requestId, evidence, destination } = input;
    if (
      record.assessments?.some((a) => a.runId === requestId) ||
      record.batches?.some(
        (b) => b.id === requestId || b.lanes.some((ids) => ids.includes(requestId)),
      )
    )
      conflict();
    const prior = record.runs.find((r) => r.id === requestId);
    if (prior) {
      if (
        prior.requester !== actor.memberId ||
        prior.question !== question ||
        !samePin(prior.evidence, evidence) ||
        JSON.stringify(prior.destination) !== JSON.stringify(destination)
      )
        conflict();
      return;
    }
    if (destination.kind === "listener") {
      const run = await dispatchListener(
        this.team,
        actor,
        board,
        { question, evidence, connectionId: destination.connectionId },
        requestId,
      );
      record.runs.unshift(run);
      await this.store.put(record);
      return;
    }
    requireText(question);
    const brief = board.briefs.find((b) => samePin(b, evidence));
    if (!brief) conflict();
    const run: DispatchRun = {
      id: requestId,
      requester: actor.memberId,
      createdAt: new Date().toISOString(),
      evidence,
      destination,
      target: "",
      question,
      status: "running",
    };
    if (!board.cloud || !authorized(board, run)) denied();
    if (!board.roomRemaining || !board.memberRemaining)
      throw new AppError(ErrorCode.Conflict, "TEAM_DISPATCH_QUOTA");
    if (board.runs.some((r) => r.destination.kind === "cloud" && ongoing(r))) conflict();
    run.target = board.cloud.name;
    record.cloudLease = { id: run.id, policy };
    record.runs.unshift(run);
    await this.store.put(record);
    return { id: run.id, question, excerpt: brief.excerpt };
  }

  // Commit the quota reservation before any network I/O. A failed call is never retried automatically.
  private async execute(
    actor: TeamActor,
    model: TeamDispatchModel,
    target: NonNullable<Awaited<ReturnType<TeamDispatchModel["target"]>>>,
    job: { id: string; question: string; excerpt: string },
    signal: AbortSignal,
  ) {
    const controller = new AbortController();
    const deadline = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(45000)]);
    const guard = async (finish = false, result?: string) => {
      const current = await model.target(actor.roomId);
      await this.access(actor, current?.info, async ({ board, record }) => {
        const run = record.runs.find((r) => r.id === job.id);
        const view = board.runs.find((r) => r.id === job.id);
        if (!run || view?.status !== "running" || !authorized(board, run)) conflict();
        if (finish) {
          if (deadline.aborted) run.status = "cancelled";
          else if (!result) run.status = "failed";
          else {
            run.status = "review";
            run.result = result;
          }
          await this.store.put(record);
        }
      });
    };
    let checking = false;
    const timer = setInterval(() => {
      if (checking || deadline.aborted) return;
      checking = true;
      void guard()
        .catch(() => controller.abort())
        .finally(() => {
          checking = false;
        });
    }, 750);
    try {
      await guard();
      const result = await target
        .answer(job.question, job.excerpt, deadline)
        .catch(() => undefined);
      await guard(true, result);
    } finally {
      clearInterval(timer);
    }
  }
}
