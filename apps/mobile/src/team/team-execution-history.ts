import type { TeamExecutionPage } from "@agentdesk/shared";

const historyLimit = 240;

export const emptyExecutionHistory: TeamExecutionPage = {
  entries: [],
  cursor: 0,
  truncated: false,
};

export function mergeExecutionPage(
  history: TeamExecutionPage,
  page: TeamExecutionPage,
): TeamExecutionPage | null {
  const first = page.entries[0];
  const last = page.entries.at(-1);
  if (!first || !last) {
    if (page.truncated) return null;
    if (page.cursor === history.cursor) return history;
    return page.cursor === 0 ? emptyExecutionHistory : null;
  }

  // A restored server replays from zero when the client cursor is ahead of its history.
  const replayed = first.seq <= history.cursor;
  const base = replayed ? emptyExecutionHistory : history;
  const hasGap = first.seq > base.cursor + 1;
  if (
    page.cursor !== last.seq ||
    hasGap !== page.truncated ||
    page.entries.some((entry, index) => entry.seq !== first.seq + index)
  ) {
    return null;
  }

  const entries = page.truncated ? page.entries : [...base.entries, ...page.entries];
  return {
    cursor: page.cursor,
    entries: entries.slice(-historyLimit),
    truncated: base.truncated || page.truncated || entries.length > historyLimit,
  };
}
