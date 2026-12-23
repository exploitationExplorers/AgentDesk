import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  TeamDeadlineList,
  TeamReminderDecision,
  TeamReminderQueue,
  TeamReminderReceipt,
  TeamTaskDeadline,
  TeamTaskDeadlineChange,
} from "@agentdesk/shared";
import { TeamHttpError, teamRequest } from "./team-api";

const REMINDER_KEY = (roomId: string, memberId: string) =>
  ["team", roomId, memberId, "memory-reminders"] as const;
const DEADLINE_KEY = (roomId: string, memberId: string) =>
  ["team", roomId, memberId, "memory-deadlines"] as const;

export function toUtcMillisIso(localDateTime: string): string | null {
  const trimmed = localDateTime.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export function toLocalDateTimeValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}T${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
}

export function useTeamReminders({
  roomId,
  memberId,
  token,
  owner,
  loadReminders = true,
  refreshed,
}: {
  roomId: string;
  memberId: string;
  token: string;
  owner: boolean;
  loadReminders?: boolean;
  refreshed?: () => Promise<unknown>;
}) {
  const queryClient = useQueryClient();
  const [conflictReloaded, setConflictReloaded] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<TeamReminderReceipt>();
  const enabled = owner && Boolean(roomId && memberId && token);
  const reminderKey = REMINDER_KEY(roomId, memberId);
  const deadlineKey = DEADLINE_KEY(roomId, memberId);

  // Clear cached reminder and deadline queues whenever room or identity changes.
  useEffect(() => {
    setConflictReloaded(false);
    setLastReceipt(undefined);
    return () => {
      queryClient.removeQueries({ queryKey: reminderKey, exact: true });
      queryClient.removeQueries({ queryKey: deadlineKey, exact: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, memberId, queryClient]);

  const reloadAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: reminderKey }),
      queryClient.invalidateQueries({ queryKey: deadlineKey }),
      refreshed?.(),
    ]);
  };

  const remindersQuery = useQuery({
    queryKey: reminderKey,
    enabled: enabled && loadReminders,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    queryFn: async ({ signal }) => {
      const parsed = TeamReminderQueue.parse(
        await teamRequest<unknown>("/memory/reminders", token, undefined, signal),
      );
      if (parsed.roomId !== roomId) throw new Error("TEAM_REMINDER_SCOPE_MISMATCH");
      return parsed;
    },
  });

  const deadlinesQuery = useQuery({
    queryKey: deadlineKey,
    enabled,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const parsed = TeamDeadlineList.parse(
        await teamRequest<unknown>("/memory/deadlines", token, undefined, signal),
      );
      if (parsed.roomId !== roomId) throw new Error("TEAM_DEADLINE_SCOPE_MISMATCH");
      return parsed;
    },
  });

  const decideMutation = useMutation({
    mutationFn: async (input: TeamReminderDecision) => {
      const payload = TeamReminderDecision.parse(input);
      return TeamReminderReceipt.parse(
        await teamRequest<unknown>("/memory/reminders/decisions", token, payload),
      );
    },
    onSuccess: (receipt) => {
      setConflictReloaded(false);
      setLastReceipt(receipt);
      void reloadAll();
    },
    onError: (error) => {
      if (error instanceof TeamHttpError && error.status === 409) {
        setConflictReloaded(true);
        void reloadAll();
      }
    },
  });

  const deadlineMutation = useMutation({
    mutationFn: async (input: TeamTaskDeadlineChange) => {
      const payload = TeamTaskDeadlineChange.parse(input);
      return TeamTaskDeadline.parse(
        await teamRequest<unknown>("/memory/deadlines", token, payload),
      );
    },
    onSuccess: (updated) => {
      setConflictReloaded(false);
      queryClient.setQueryData<TeamDeadlineList>(deadlineKey, (prev) => {
        if (!prev) return { roomId, items: [updated] };
        const exists = prev.items.some((item) => item.id === updated.id);
        return {
          ...prev,
          items: exists
            ? prev.items.map((item) => (item.id === updated.id ? updated : item))
            : [...prev.items, updated],
        };
      });
      void reloadAll();
    },
    onError: (error) => {
      if (error instanceof TeamHttpError && error.status === 409) {
        setConflictReloaded(true);
        void reloadAll();
      }
    },
  });

  return {
    remindersQuery,
    deadlinesQuery,
    decideMutation,
    deadlineMutation,
    conflictReloaded,
    clearConflictNotice: () => setConflictReloaded(false),
    lastReceipt,
    reloadAll,
  };
}
