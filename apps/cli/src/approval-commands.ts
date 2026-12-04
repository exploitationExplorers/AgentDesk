import type { Approval } from "@agentdesk/shared";
import { apiRequest } from "./client.js";
import { cliTranslation } from "./i18n/i18n.js";
import { runningState } from "./lifecycle.js";

export async function listApprovals(home: string, workerPath: string, json: boolean | undefined) {
  const state = await runningState(home, workerPath);
  const approvals = await (await apiRequest<Approval[]>(state, "/approvals?status=pending")).json();
  if (json) {
    console.info(JSON.stringify(approvals, null, 2));
    return;
  }
  if (!approvals.length) {
    console.info(cliTranslation("approval-command").catalog.pendingEmpty);
    return;
  }
  for (const approval of approvals)
    console.info(`${approval.id} [${approval.risk}] ${approval.title}\n${approval.detail}`);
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
  const { catalog } = cliTranslation("approval-command");
  console.info(approved ? catalog.approved : catalog.rejected);
}
