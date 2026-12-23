import { InboxSeat } from "./contracts/collaboration-inbox";
import type { CollaborationMessage } from "./contracts/collaboration";

const seats = InboxSeat.options;
export const inboxMemberId = (seat: InboxSeat) => `local-inbox:${seat}`;
export const inboxSeatFor = (id: string) => seats.find((seat) => inboxMemberId(seat) === id);

export function mentionedInboxSeats(content: string) {
  return seats.filter((seat) => new RegExp(`(?:^|[^\\w@])@${seat}(?![\\w-])`, "iu").test(content));
}

// Routing is shared by inbox reads and reply admission. Everyone sees the transcript;
// a mention assigns responsibility, it does not create a private message.
export function inboxTargets(
  message: CollaborationMessage,
  parent?: CollaborationMessage,
): InboxSeat[] {
  const explicit = seats.filter((seat) => message.mentionIds.includes(inboxMemberId(seat)));
  if (explicit.length) return explicit;
  const typed = mentionedInboxSeats(message.content);
  if (typed.length) return typed;
  if (/@all agents\b/i.test(message.content)) return [...seats];
  if (message.author.kind !== "owner")
    return seats.filter((seat) => inboxMemberId(seat) !== message.author.id);
  const recipient = parent && inboxSeatFor(parent.author.id);
  if (recipient) return [recipient];
  const design =
    /\b(?:ui|ux|css|layout|animation|design|tailwind|figma|frontend)\b|页面|界面|动画|动效|交互|样式|布局|视觉|原型|配色|图标|前端/iu.test(
      message.content,
    );
  const engineering =
    /\b(?:api|backend|database|tests?|schema|server|review)\b|接口|后端|数据库|服务端|验收|测试|联调|权限|架构|审查/iu.test(
      message.content,
    );
  return design && engineering ? [...seats] : [design ? "gemini" : "codex"];
}
