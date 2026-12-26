import { randomUUID } from "node:crypto";
import type { DispatchBoard, DispatchItem, DispatchRun } from "@agentdesk/shared";
import type { TeamActor, TeamService } from "./team";
import { conflict, requireText, samePin } from "./team-dispatch-board";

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
