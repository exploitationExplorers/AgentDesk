import { z } from "zod";

const approvalTarget = z.object({ roomId: z.uuid(), approvalId: z.uuid() });
export type TeamApprovalTarget = z.infer<typeof approvalTarget>;

export function parseTeamApprovalTarget(value: unknown): TeamApprovalTarget | undefined {
  const result = approvalTarget.safeParse(value);
  return result.success ? result.data : undefined;
}
