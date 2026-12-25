import { Button } from "@agentdesk/ui";
import type { TeamDetail } from "@agentdesk/shared";
import { TeamCollectionHeader, useTeamCollection } from "./TeamCollection";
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

  const { filtered, filters, query, setQuery } = useTeamCollection(
    data.tasks,
    [
      {
        name: t("connect.todo"),
        matches: (item) =>
          item.status === "blocked" || (item.status === "queued" && !item.executionRequestedAt),
      },
      {
        name: t("connect.active"),
        matches: (item) =>
          item.status === "running" || (item.status === "queued" && !!item.executionRequestedAt),
      },
      { name: t("taskCard.status.submitted"), matches: (item) => item.status === "submitted" },
      {
        name: t("connect.archived"),
        matches: (item) => item.status === "approved" || item.status === "cancelled",
      },
    ],
    (item) =>
      [
        item.title,
        item.instructions,
        data.members.find((member) => member.id === item.assigneeId)?.name,
      ].join(" "),
  );
  const visible = new Set(filtered);
  return (
    <section className="team-tasks studio-collection">
      <div className="mx-auto max-w-5xl">
        <TeamCollectionHeader
          title={t("connect.list")}
          searchLabel={t("connect.searchTasks")}
          query={query}
          setQuery={setQuery}
        >
          {owner ? (
            <Button variant="primary" className="cc-primary" onClick={onAssign}>
              <Plus size={16} />
              {t("page.assignTask")}
            </Button>
          ) : null}
        </TeamCollectionHeader>
        {filters}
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
        {!!data.tasks.length && !filtered.length && (
          <p role="status" className="text-sm text-muted">
            {t("connect.noResults")}
          </p>
        )}
        <div className="space-y-3">
          {data.tasks.map((item) => (
            <TeamTaskCard
              onLocateSource={locateMessage}
              key={item.id}
              hidden={!visible.has(item)}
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
        </div>
      </div>
    </section>
  );
}
