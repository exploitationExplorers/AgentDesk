import type { TeamMessage } from "@agentdesk/shared";

// Only plain audit text can collapse. New receipt types stay visible without a client update.
const plainFields: ReadonlySet<string> = new Set<keyof TeamMessage>([
  "id",
  "roomId",
  "seq",
  "authorId",
  "authorKind",
  "content",
  "createdAt",
  "mentionIds",
]);

export function groupTeamActivity(messages: readonly TeamMessage[]) {
  const quoted = new Set(messages.map((message) => message.replyToId));
  const rows: (TeamMessage | TeamMessage[])[] = [];
  let run: TeamMessage[] = [];
  const flush = () => {
    if (!run.length) return;
    if (run.length >= 3) rows.push(run);
    else rows.push(...run);
    run = [];
  };

  for (const message of messages) {
    const previous = run.at(-1);
    if (previous && (previous.roomId !== message.roomId || previous.seq + 1 !== message.seq))
      flush();
    if (
      message.authorKind === "system" &&
      !quoted.has(message.id) &&
      message.mentionIds.length === 0 &&
      Object.entries(message).every(([key, value]) => value === undefined || plainFields.has(key))
    ) {
      run.push(message);
    } else {
      flush();
      rows.push(message);
    }
  }
  flush();
  return rows;
}
