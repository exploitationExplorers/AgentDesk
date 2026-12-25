import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  TeamExperienceLessons,
  type TeamExperienceDraft,
  TeamExperienceIndex,
  TeamExperienceQueue,
  type TeamDetail,
} from "@agentdesk/shared";
import { teamRequest } from "./team-api";
import type { WorkstreamMemoryStatus } from "./TeamChatWorkstream";

const experiencePath = "/memory/experience";

function parseQueue(raw: unknown, roomId: string) {
  const result = TeamExperienceQueue.parse(raw);
  if ([...result.drafts, ...result.recent].some((item) => item.roomId !== roomId))
    throw new Error("TEAM_EXPERIENCE_SCOPE");
  return result;
}

export function useTeamExperienceQueue(
  roomId: string,
  memberId: string,
  token: string,
  taskId?: string,
) {
  return useQuery({
    queryKey: ["team", roomId, memberId, "knowledge", "experience", "queue", taskId],
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const path = taskId
        ? `${experiencePath}?taskId=${encodeURIComponent(taskId)}`
        : experiencePath;
      return parseQueue(await teamRequest<unknown>(path, token, undefined, signal), roomId);
    },
  });
}

export function useTeamReviewLessons(draft: TeamExperienceDraft, memberId: string, token: string) {
  const { roomId, taskId, revision, attempt } = draft;
  return useQuery({
    queryKey: [
      "team",
      roomId,
      memberId,
      "knowledge",
      "experience",
      "lessons",
      taskId,
      revision,
      attempt,
    ],
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const path = `${experiencePath}?view=lessons&taskId=${encodeURIComponent(taskId)}`;
      const result = TeamExperienceLessons.parse(
        await teamRequest<unknown>(path, token, undefined, signal),
      );
      if (
        result.roomId !== roomId ||
        result.taskId !== taskId ||
        result.attempt !== attempt ||
        result.revision !== revision
      )
        throw new Error("TEAM_EXPERIENCE_SCOPE");
      return result.lessons;
    },
  });
}

function parseStatuses(raw: unknown, roomId: string): TeamExperienceIndex["entries"] {
  const index = TeamExperienceIndex.safeParse(raw);
  if (index.success) {
    if (index.data.roomId !== roomId) throw new Error("TEAM_EXPERIENCE_SCOPE");
    return index.data.entries;
  }
  // Previous hosts ignore the view parameter and return a bounded review queue.
  const queue = parseQueue(raw, roomId);
  return [
    ...queue.drafts.map(({ taskId, attempt, revision }) => ({
      taskId,
      attempt,
      revision,
      status: "pending" as const,
    })),
    ...queue.recent.map(({ taskId, attempt, revision, action }) => ({
      taskId,
      attempt,
      revision,
      status: action === "approve" ? ("approved" as const) : ("dismissed" as const),
    })),
  ];
}

export function useChatExperienceStatus(detail: TeamDetail, token: string, canReview: boolean) {
  const roomId = detail.room.id;
  const enabled =
    canReview &&
    detail.tasks.some(
      (task) => task.sourceMessageId && task.kind === "develop" && task.status === "approved",
    );
  const statuses = useQuery({
    queryKey: ["team", roomId, detail.me.id, "knowledge", "experience", "status"],
    enabled,
    refetchInterval: enabled ? 15000 : false,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      parseStatuses(
        await teamRequest<unknown>(`${experiencePath}?view=status`, token, undefined, signal),
        roomId,
      ),
  });
  return useMemo(() => {
    const result = new Map<string, WorkstreamMemoryStatus>();
    if (!enabled || !statuses.data || statuses.isError) return result;
    const tasks = new Map(detail.tasks.map((task) => [task.id, task]));
    for (const entry of statuses.data) {
      const task = tasks.get(entry.taskId);
      if (
        task?.status === "approved" &&
        task.attempt === entry.attempt &&
        task.delivery?.revision === entry.revision
      )
        result.set(entry.taskId, entry.status);
    }
    return result;
  }, [enabled, detail.tasks, statuses.data, statuses.isError]);
}
