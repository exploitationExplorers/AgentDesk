import {
  AppError,
  ErrorCode,
  InboxRequest,
  InboxPage,
  InboxSeat,
  inboxMemberId as memberId,
  inboxSeatFor as seatFor,
  mentionedInboxSeats as mentionedSeats,
  inboxTargets,
  type CollaborationMember,
  type CollaborationMessage,
  type CollaborationRoom,
} from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import { newId, nowIso } from "../util";
import { canRecallMemory } from "./memory-safety";
import type { AsyncDocumentRepository } from "./storage/async-ports";

const roomId = "local-design-engineering";
const seats = InboxSeat.options;
function safeContent(content: string) {
  return (
    canRecallMemory(content) &&
    !Array.from(content).some((character) => {
      const code = character.charCodeAt(0);
      return (code < 32 && ![9, 10, 13].includes(code)) || code === 127;
    })
  );
}

function canReply(message: CollaborationMessage, seat: InboxSeat, history: CollaborationMessage[]) {
  return (
    message.author.id !== memberId(seat) &&
    inboxTargets(
      message,
      history.find((item) => item.id === message.replyToId),
    ).includes(seat) &&
    safeContent(message.content)
  );
}

function unreadTasks(history: CollaborationMessage[], seat: InboxSeat, after: number) {
  const answered = new Set(
    history
      .filter((message) => message.author.id === memberId(seat))
      .map((message) => message.replyToId),
  );
  // Plain acknowledgements are context, not a reason to start an endless agent ping-pong.
  return history.filter(
    (message) =>
      message.seq > after &&
      !answered.has(message.id) &&
      (message.author.kind === "owner" || message.mentionIds.includes(memberId(seat))) &&
      canReply(message, seat, history),
  );
}

// A private, same-OS-user mailbox, not an executor. Seats are labels, not account authentication.
// No room selector, provider key, tool access or owner authorization crosses this interface.
export class CollaborationInbox {
  constructor(
    private readonly business: BusinessDatabase,
    private readonly rooms: AsyncDocumentRepository<CollaborationRoom>,
    private readonly members: AsyncDocumentRepository<CollaborationMember>,
    private readonly messages: AsyncDocumentRepository<CollaborationMessage>,
  ) {}

  async open(name: string, topic: string) {
    return this.business
      .transaction(async () => {
        const existing = await this.rooms.get(roomId);
        if (existing) return existing;
        const createdAt = nowIso();
        for (const seat of seats) {
          await this.members.put({
            id: memberId(seat),
            name: seat === "gemini" ? "Gemini" : "Codex",
            agent: seat === "gemini" ? "research" : "reviewer",
            modelSelection: { providerId: "local-inbox", model: seat },
            createdAt,
            available: false,
          });
        }
        return this.rooms.put({
          id: roomId,
          name,
          topic,
          createdAt,
          updatedAt: createdAt,
          status: "idle",
          round: 0,
          maxRounds: 1,
          participants: seats.map((seat) => ({
            memberId: memberId(seat),
            role: seat === "gemini" ? "research" : "verify",
          })),
        });
      })
      .immediate();
  }

  async handle(raw: unknown): Promise<InboxPage> {
    const request = InboxRequest.parse(raw);
    return this.business
      .transaction(async () => {
        const room = await this.rooms.get(roomId);
        if (!room || !room.participants.some((item) => item.memberId === memberId(request.seat)))
          throw new AppError(ErrorCode.Forbidden, "INBOX_UNAVAILABLE");
        const history = (await this.messages.list())
          .filter((message) => message.roomId === roomId)
          .sort((left, right) => left.seq - right.seq);
        const entries =
          request.action === "reply"
            ? [await this.reply(room, history, request)]
            : request.action === "pending"
              ? unreadTasks(history, request.seat, request.after)
              : history.filter((message) => message.seq > request.after);
        const page = entries.slice(0, 20);
        return InboxPage.parse({
          roomId,
          more: entries.length > page.length,
          messages: page.map((message) => ({
            seq: message.seq,
            sender: message.author.kind === "owner" ? "owner" : seatFor(message.author.id),
            content: safeContent(message.content) ? message.content : "[REDACTED]",
            to: inboxTargets(
              message,
              history.find((item) => item.id === message.replyToId),
            ),
            replyTo: history.find((item) => item.id === message.replyToId)?.seq,
          })),
        });
      })
      .immediate();
  }

  private async reply(
    room: CollaborationRoom,
    history: CollaborationMessage[],
    request: Extract<InboxRequest, { action: "reply" }>,
  ) {
    const { seat, content, to } = request;
    const member = await this.members.get(memberId(seat));
    if (!member || member.modelSelection.providerId !== "local-inbox" || !safeContent(content))
      throw new AppError(ErrorCode.Forbidden, "INBOX_REJECTED");
    const parent = history.find((item) => item.seq === to);
    if (to !== 0 && (!parent || !canReply(parent, seat, history)))
      throw new AppError(ErrorCode.Conflict, "INBOX_INVALID_TARGET");
    // Sequence zero is a one-time introduction. One reply per seat per message makes retries safe.
    const existing = history.find(
      (item) => item.author.id === member.id && item.replyToId === parent?.id,
    );
    if (existing) {
      if (existing.content !== content)
        throw new AppError(ErrorCode.Conflict, "INBOX_ALREADY_REPLIED");
      return existing;
    }
    if (history.length >= 500) throw new AppError(ErrorCode.Conflict, "INBOX_FULL");
    const createdAt = nowIso();
    const message = await this.messages.put({
      id: newId(),
      roomId,
      seq: (history.at(-1)?.seq ?? 0) + 1,
      author: {
        kind: "agent",
        id: member.id,
        name: member.name,
        agent: member.agent,
        modelSelection: member.modelSelection,
      },
      round: room.round,
      status: "complete",
      content,
      replyToId: parent?.id,
      mentionIds: mentionedSeats(content)
        .filter((target) => target !== seat)
        .map(memberId),
      evidence: [],
      toolCalls: [],
      createdAt,
    });
    await this.rooms.put({ ...room, updatedAt: createdAt });
    return message;
  }
}
