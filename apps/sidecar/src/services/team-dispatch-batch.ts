import { randomUUID } from "node:crypto";
import type { DispatchAction, DispatchBoard, DispatchItem, DispatchRun } from "@agentdesk/shared";
import type { TeamActor, TeamService } from "./team";
import { conflict, denied, requireText, samePin, type DispatchRecord } from "./team-dispatch-board";

type BatchChange = Extract<DispatchAction, { action: "batch" | "revise" | "stopBatch" }>;

export async function dispatchListener(
  team: TeamService,
  actor: TeamActor,
  board: DispatchBoard,
  item: DispatchItem,
  id: string,
): Promise<DispatchRun> {
  const { question, evidence, connectionId } = item;
  requireText(question);
  const listener = board.listeners.find((l) => l.id === connectionId);
  if (!listener || !board.briefs.some((b) => samePin(b, evidence))) conflict();
  const message = await team.chat.post(
    actor,
    {
      requestId: randomUUID(),
      mentionIds: [],
      mentionConnectionIds: [connectionId],
      knowledgeMode: "summary",
      content: question,
    },
    undefined,
    evidence.id,
  );
  return {
    id,
    requester: actor.memberId,
    question,
    evidence,
    destination: { kind: "listener", connectionId },
    target: listener.name,
    createdAt: message.createdAt,
    messageId: message.id,
    status: "queued",
  };
}

function matches(run: DispatchRun | undefined, item: DispatchItem) {
  return (
    run?.destination.kind === "listener" &&
    run.destination.connectionId === item.connectionId &&
    run.question === item.question &&
    samePin(run.evidence, item.evidence)
  );
}

// Called only inside the room's write transaction. Inbox notifications run after commit.
export async function changeBatch(
  team: TeamService,
  actor: TeamActor,
  { record, board, owner }: { record: DispatchRecord; board: DispatchBoard; owner: boolean },
  action: BatchChange,
  signal: AbortSignal,
) {
  const batches = (record.batches ??= []);
  const runs = new Map(board.runs.map((run) => [run.id, run]));
  if (action.action === "batch") {
    const existing = batches.find((b) => b.id === action.requestId);
    if (existing) {
      if (
        existing.lanes.length !== action.items.length ||
        existing.lanes.some(([id], index) => {
          const run = runs.get(id!);
          return run?.requester !== actor.memberId || !matches(run, action.items[index]!);
        })
      )
        conflict();
      return;
    }
    if (runs.has(action.requestId)) conflict();
    const lanes: string[][] = [];
    for (const item of action.items) {
      signal.throwIfAborted();
      const id = randomUUID();
      const run = await dispatchListener(team, actor, board, item, id);
      record.runs.unshift(run);
      lanes.push([id]);
    }
    batches.unshift({ id: action.requestId, lanes });
  } else if (action.action === "revise") {
    const lane = batches.flatMap((b) => b.lanes).find((ids) => ids.includes(action.id));
    const previous = runs.get(action.id);
    if (!lane || !previous || previous.destination.kind !== "listener") conflict();
    if (previous.requester !== actor.memberId) denied();
    if (lane[lane.indexOf(action.id) + 1] === action.requestId) return;
    if (
      lane.at(-1) !== action.id ||
      lane.length >= 3 ||
      previous.status !== "returned" ||
      !previous.review ||
      runs.has(action.requestId) ||
      batches.some((b) => b.id === action.requestId)
    )
      conflict();
    const original = runs.get(lane[0]!);
    if (!original) conflict();
    // Never forward another lane's answer or allow the client to replace the reviewed evidence.
    const item = {
      connectionId: previous.destination.connectionId,
      evidence: previous.evidence,
      question: original.question + "\n\n↳ " + previous.review.reason,
    };
    const next = await dispatchListener(team, actor, board, item, action.requestId);
    lane.push(next.id);
    record.runs.unshift(next);
  } else {
    const batch = batches.find((b) => b.id === action.id);
    if (
      !batch ||
      batch.lanes.length !== action.expectedIds.length ||
      batch.lanes.some((ids, i) => ids.at(-1) !== action.expectedIds[i])
    )
      conflict();
    for (const lane of batch.lanes) {
      const run = runs.get(lane.at(-1)!);
      if (!run || run.destination.kind !== "listener") conflict();
      if (!owner && run.requester !== actor.memberId) denied();
      if (run.status !== "queued" && run.status !== "running") continue;
      await team.chat.cancel(actor, {
        messageId: run.messageId,
        connectionId: run.destination.connectionId,
      });
    }
  }
  signal.throwIfAborted();
}
