import { TeamTaskPlanInput } from "@agentdesk/shared";
import { z } from "zod";

const planDraft = TeamTaskPlanInput.extend({
  assignments: TeamTaskPlanInput.shape.assignments.unwrap().array().max(20),
  submitted: z.boolean(),
});
export type TeamPlanDraft = z.infer<typeof planDraft>;

export function planDraftKey(roomId: string, memberId: string, sourceId: string) {
  return `agentdesk.team.plan.v1:${JSON.stringify([roomId, memberId, sourceId])}`;
}

export function readPlanDraft(storageKey: string, sourceMessageId: string): TeamPlanDraft {
  const saved = sessionStorage.getItem(storageKey);
  if (saved !== null) {
    const draft = planDraft.parse(JSON.parse(saved));
    if (draft.sourceMessageId !== sourceMessageId) throw new Error("Plan source does not match.");
    return draft;
  }
  return { sourceMessageId, requestId: crypto.randomUUID(), assignments: [], submitted: false };
}

export function savePlanDraft(storageKey: string, draft: TeamPlanDraft) {
  sessionStorage.setItem(storageKey, JSON.stringify(planDraft.parse(draft)));
}
