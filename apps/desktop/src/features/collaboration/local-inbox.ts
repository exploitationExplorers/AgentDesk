import { inboxSeatFor, type InboxSeat } from "@agentdesk/shared";
import type {
  CollaborationMember,
  CollaborationMessage,
  CollaborationRoom,
} from "@agentdesk/shared";

export const LOCAL_INBOX_PROVIDER = "local-inbox";
export const LOCAL_INBOX_PREFIX = "local-inbox:";

export type LocalInboxSeat = InboxSeat;

export function isLocalInboxMember(member: CollaborationMember): boolean {
  return (
    member.modelSelection.providerId === LOCAL_INBOX_PROVIDER ||
    member.id.startsWith(LOCAL_INBOX_PREFIX)
  );
}

export function isLocalInboxRoom(
  room?: CollaborationRoom | null,
  members?: readonly CollaborationMember[],
): boolean {
  if (members && members.length > 0 && members.some(isLocalInboxMember)) {
    return true;
  }
  return Boolean(room?.participants.some((p) => p.memberId.startsWith(LOCAL_INBOX_PREFIX)));
}

export function localInboxSeat(member: CollaborationMember): LocalInboxSeat | null {
  return inboxSeatFor(member.id) ?? null;
}

export function localInboxSeatFromAuthor(
  author: CollaborationMessage["author"],
): LocalInboxSeat | null {
  return author.kind === "agent" ? (inboxSeatFor(author.id) ?? null) : null;
}

export function localInboxReadCommand(seat: LocalInboxSeat): string {
  return `pnpm duo ${seat} pending`;
}

export function localInboxReplyCommand(seat: LocalInboxSeat): string {
  return `pnpm duo ${seat} reply <seq> '...'`;
}
