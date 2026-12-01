import type { Approval } from "@agentdesk/shared";
import { apiRequest } from "./client.js";
import { runningState } from "./lifecycle.js";

export async function listApprovals(home: string, workerPath: string, json: boolean | undefined) {
  const state = await runningState(home, workerPath);
  const approvals = await (await apiRequest<Approval[]>(state, "/approvals?status=pending")).json();
  if (json) console.info(JSON.stringify(approvals, null, 2));
  else if (!approvals.length) console.info("暂无待处理审批。");
  else
    for (const item of approvals)
      console.info(`${item.id} [${item.risk}] ${item.title}\n${item.detail}`);
}

export async function approvalCommand(
  home: string,
  workerPath: string,
  id: string,
  approved: boolean,
) {
  const state = await runningState(home, workerPath);
  await apiRequest(state, `/approvals/${encodeURIComponent(id)}`, {
    method: "POST",
    body: JSON.stringify({ approved }),
  });
  console.info(approved ? "已批准。" : "已拒绝。");
}
