import { TeamDetail, TeamMessage, TeamTask } from "@agentdesk/shared";
import { z } from "zod";
import { TeamDiscussion } from "./team-collaboration";

export const TeamProjectSnapshot = TeamDetail.pick({ room: true }).extend({
  me: TeamDetail.shape.me.omit({ connections: true }),
  members: TeamDetail.shape.members.element
    .pick({ id: true, roomId: true, name: true, executor: true })
    .array()
    .optional(),
  messages: z.preprocess(
    (value) =>
      Array.isArray(value)
        ? value.filter(
            (message: unknown) =>
              typeof message === "object" && message !== null && "taskId" in message,
          )
        : value,
    TeamMessage.array().default([]),
  ),
  tasks: z.array(
    TeamTask.pick({
      id: true,
      roomId: true,
      title: true,
      status: true,
      instructions: true,
      progress: true,
    })
      .extend({
        assigneeId: TeamTask.shape.assigneeId.optional(),
        updatedAt: TeamTask.shape.updatedAt.optional(),
      })
      .strip(),
  ),
});
export const WithDiscussion = z
  .preprocess(
    (value) => ({ detail: value, discussion: value }),
    z.object({ detail: TeamProjectSnapshot, discussion: TeamDiscussion }),
  )
  .transform(({ detail, discussion }) => ({ ...detail, discussion }));
export type TeamProjectSnapshot = z.infer<typeof TeamProjectSnapshot> & {
  discussion?: TeamDiscussion;
};
