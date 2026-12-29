import type { TeamRecallRegressionBoard } from "@agentdesk/shared";

type Run = TeamRecallRegressionBoard["history"][number];

// The service projects each batch onto the visible case IDs, with one result per case.
// A partial run can update an individual result without becoming a suite-wide data point.
export function recallTrend(history: readonly Run[], visible: number) {
  if (!visible) return [];
  return history
    .filter(
      ({ total, passed, failed, errors }) =>
        total === visible && errors === 0 && passed + failed === total,
    )
    .map(({ passed }) => Math.round((100 * passed) / visible))
    .reverse();
}
