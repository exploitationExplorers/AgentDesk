import { useQuery } from "@tanstack/react-query";
import type { SessionWorkbench } from "@agentdesk/shared";
import { z } from "zod";
import { api } from "../../lib/api";
import type { LiveStep } from "./useChatStream";

const questionOption = z.union([
  z.string(),
  z.object({ title: z.string(), description: z.string().optional().catch(undefined) }),
]);
const questionPayload = z.object({
  options: z.array(questionOption.optional().catch(undefined)).optional().catch(undefined),
  index: z.number().optional().catch(undefined),
  total: z.number().optional().catch(undefined),
});

export function useChatApprovals(workbench: SessionWorkbench | undefined, steps: LiveStep[] = []) {
  const { data } = useQuery({
    queryKey: ["approvals", "pending"],
    queryFn: () => api.approvals("pending"),
    refetchInterval: 2500,
  });
  const pendingIds = new Set(workbench?.pendingApprovalIds);
  const taskApprovalId = workbench?.task?.pendingApprovalId;
  if (taskApprovalId) pendingIds.add(taskApprovalId);

  const liveApprovals = steps.filter((step) => step.kind === "approval");
  const liveIds = new Set(liveApprovals.map((step) => step.approvalId));
  const liveQuestionId = liveApprovals.findLast((step) => step.question)?.approvalId;
  const action = data?.find(
    (item) => item.kind !== "question" && (pendingIds.has(item.id) || liveIds.has(item.id)),
  );
  const approval = data?.find(
    (item) => item.kind === "question" && (pendingIds.has(item.id) || item.id === liveQuestionId),
  );
  if (!approval) return { action, question: undefined };

  const parsed = questionPayload.safeParse(approval.payload);
  const fields = parsed.success ? parsed.data : undefined;
  return {
    action,
    question: {
      approval,
      options: fields?.options?.filter((option) => option !== undefined) ?? [],
      index: fields?.index,
      total: fields?.total,
    },
  };
}
