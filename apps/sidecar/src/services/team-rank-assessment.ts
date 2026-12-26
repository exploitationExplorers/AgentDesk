import type { DispatchAction, DispatchBoard } from "@agentdesk/shared";
import type { TeamActor, TeamService } from "./team";
import { conflict, denied, samePin, type DispatchRecord } from "./team-dispatch-board";
import { dispatchListener } from "./team-dispatch-batch";

type Request = Extract<DispatchAction, { action: "rankCheck" }>;

export async function requestRankAssessment(
  team: TeamService,
  actor: TeamActor,
  { board, record, owner }: { board: DispatchBoard; record: DispatchRecord; owner: boolean },
  input: Request,
) {
  if (!owner) denied();
  const { stage, operationId, requestId, connectionId, evidence } = input;
  const operation = await team.operations.readApproval(actor, operationId);
  const order = operation.preview.order;
  if (
    !order?.rank ||
    order.environment !== "test" ||
    operation.tool !== "record.order.update" ||
    operation.requester.kind !== "human"
  )
    denied();
  const assessments = (record.assessments ??= []);
  const prior = assessments.find((a) => a.runId === requestId);
  const existing = board.runs.find((r) => r.id === requestId);
  if (existing || prior || record.batches?.some((b) => b.id === requestId)) {
    if (
      prior?.operationId !== operationId ||
      prior.stage !== stage ||
      existing?.requester !== actor.memberId ||
      existing.destination.kind !== "listener" ||
      existing.destination.connectionId !== connectionId ||
      !samePin(existing.evidence, evidence)
    )
      conflict();
    return;
  }
  const brief = board.briefs.find((b) => samePin(b, evidence));
  if (!brief || !/\bsortOrder\b/i.test(brief.excerpt)) conflict();
  for (const link of assessments.filter((a) => a.operationId === operationId)) {
    const run = board.runs.find((r) => r.id === link.runId);
    if (!run || run.destination.kind !== "listener") conflict();
    if (link.stage === stage && !["stale", "cancelled", "failed"].includes(run.status)) conflict();
    if (link.stage !== stage && run.destination.connectionId === connectionId) denied();
  }
  const zh = input.language === "zh-CN";
  const facts =
    "test · " +
    order.direction +
    " · sortOrder " +
    order.beforeValue +
    " → " +
    order.afterValue +
    " · #" +
    order.beforePosition +
    " → #" +
    order.afterPosition;
  let question: string;
  if (stage === "proposal") {
    if (operation.status !== "pending") conflict();
    question =
      (zh
        ? "只读检查排序预览的方向与位置是否一致，用一句话说明，不执行操作。"
        : "Check whether rank and value directions agree. One sentence. No actions. ") + facts;
  } else {
    if (operation.status !== "completed") conflict();
    const readback = operation.execution.orderReadback;
    if (
      !readback?.nonTargetFieldsPreserved ||
      readback.observedPosition !== order.afterPosition ||
      readback.observedValue !== order.afterValue
    )
      conflict();
    question =
      (zh
        ? "独立复核测试环境的执行回读是否与预览一致。用一句话说明，不执行操作。"
        : "Independently compare the readback with the preview. One sentence. No actions. ") +
      facts +
      " · observed #" +
      readback.observedPosition +
      " · sortOrder " +
      readback.observedValue +
      " · other fields preserved";
  }
  const run = await dispatchListener(
    team,
    actor,
    board,
    { connectionId, evidence, question },
    requestId,
  );
  record.runs.unshift(run);
  assessments.unshift({ operationId, stage, runId: run.id });
}
