import type { TeamDetail } from "@agentdesk/shared";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { TeamTaskCard } from "./TeamTaskCard";
import { useTeamReminders } from "./use-team-reminders";

interface TaskPanelProps {
  data: TeamDetail;
  token: string;
  busy: boolean;
  mutate: (request: { path: string; body: unknown }) => void;
  refreshed: () => Promise<unknown>;
  locateMessage: (id: string) => void;
  onAssign: () => void;
}

export function TeamTaskPanel({
  data,
  token,
  busy,
  mutate,
  refreshed,
  locateMessage,
  onAssign,
}: TaskPanelProps) {
  const { t } = useTranslation("team");
  const owner = data.me.role === "owner";
  const ownerDeadlines = useTeamReminders({
    roomId: data.room.id,
    memberId: data.me.id,
    token,
    owner,
    loadReminders: false,
    refreshed,
  });
  const deadlineByTask = new Map(
    (ownerDeadlines.deadlinesQuery.data?.items ?? []).map((item) => [item.id, item]),
  );

  return (
    <section className="team-tasks">
      <div className="team-task-top">
        <p>{t("page.taskFlow")}</p>
        {owner ? (
          <button className="cc-primary" onClick={onAssign}>
            <Plus size={16} />
            {t("page.assignTask")}
          </button>
        ) : null}
      </div>
      {owner && ownerDeadlines.conflictReloaded && (
        <p
          role="status"
          className="rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-fg"
        >
          {t("deadlines.conflictReloaded")}
        </p>
      )}
      {owner &&
        (ownerDeadlines.deadlinesQuery.isError || ownerDeadlines.deadlineMutation.isError) &&
        !ownerDeadlines.conflictReloaded && (
          <p role="alert" className="text-xs text-danger">
            {t("deadlines.error")}
          </p>
        )}
      {!data.tasks.length ? <p className="team-muted">{t("page.emptyTasks")}</p> : null}
      {data.tasks.map((item) => (
        <TeamTaskCard
          onLocateSource={locateMessage}
          key={item.id}
          task={item}
          token={token}
          detail={data}
          busy={busy}
          deadline={owner ? deadlineByTask.get(item.id) : undefined}
          deadlineBusy={ownerDeadlines.deadlineMutation.isPending}
          onSaveDeadline={
            owner ? (change) => ownerDeadlines.deadlineMutation.mutate(change) : undefined
          }
          control={(controlAction) =>
            mutate({
              path: `/tasks/${item.id}/control`,
              body: { action: controlAction },
            })
          }
          onOpinion={(connectionId, content, reviewDiff) => {
            if (!item.delivery) return;
            mutate({
              path: `/tasks/${item.id}/opinions`,
              body: {
                requestId: crypto.randomUUID(),
                attempt: item.attempt,
                revision: item.delivery.revision,
                connectionId,
                content,
                reviewDiff,
              },
            });
          }}
          onReassign={(body) => mutate({ path: `/tasks/${item.id}/reassign`, body })}
          review={(input) =>
            mutate({
              path: `/tasks/${item.id}/review`,
              body: input,
            })
          }
        />
      ))}
    </section>
  );
}
