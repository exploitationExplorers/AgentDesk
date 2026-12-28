import { z } from "zod";
import { TeamOperationToolId } from "./team-operation";

export const TeamTodoGroup = z.enum(["approval", "review", "unresolved", "exception"]);
export type TeamTodoGroup = z.infer<typeof TeamTodoGroup>;
export const TeamTodoQuery = z.strictObject({
  group: TeamTodoGroup.optional(),
  offset: z
    .string()
    .regex(/^(0|[1-9]\d{0,7})$/)
    .transform(Number)
    .optional(),
});
const base = z.strictObject({ id: z.uuid(), at: z.iso.datetime(), group: TeamTodoGroup });
const label = z.string().min(1).max(200);
export const TeamProjectTodo = z.discriminatedUnion("source", [
  base.extend({
    source: z.literal("task"),
    title: label,
    state: z.enum(["review", "overdue", "blocked", "dependency", "lease_expired"]),
  }),
  base.extend({
    source: z.literal("operation"),
    tool: TeamOperationToolId,
    state: z.enum(["pending", "needs_review", "conflicted"]),
  }),
  base.extend({
    source: z.literal("sop"),
    title: label.optional(),
    state: z.enum(["waiting_input", "paused", "interrupted", "failed", "lesson"]),
  }),
  base.extend({
    source: z.literal("reply"),
    agent: label.optional(),
    version: z.int().positive(),
    state: z.enum(["pending", "unresolved"]),
  }),
]);
export type TeamProjectTodo = z.infer<typeof TeamProjectTodo>;
export const TeamTodoPageSize = 20;
export const TeamProjectTodos = z.strictObject({
  roomId: z.uuid(),
  memberId: z.uuid(),
  accessRevision: z.int().nonnegative(),
  counts: z.record(TeamTodoGroup, z.int().nonnegative()),
  offset: z.int().nonnegative(),
  items: TeamProjectTodo.array().max(TeamTodoPageSize),
});
export type TeamProjectTodos = z.infer<typeof TeamProjectTodos>;
