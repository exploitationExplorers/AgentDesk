import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PrimaryTeamRepositoryId,
  repositoryWorkerAvailable,
  teamCan,
  teamWorkerCandidates,
  type TeamDetail,
  type TeamTask,
  type TeamTaskReassignInput,
} from "@agentdesk/shared";

type TeamTaskRerouteProps = {
  task: TeamTask;
  detail: TeamDetail;
  busy: boolean;
  onReassign: (input: TeamTaskReassignInput) => void;
};

type RerouteOption = {
  assigneeId: string;
  connectionId: string;
  label: string;
};

export function TeamTaskReroute({ task, detail, busy, onReassign }: TeamTaskRerouteProps) {
  const { t } = useTranslation("team");
  const selectId = useId();
  const [selectedConnectionId, setSelectedConnectionId] = useState("");

  if (detail.me.role !== "owner" || (task.status !== "blocked" && task.status !== "queued")) {
    return null;
  }

  const now = Date.now();
  const repositoryId = task.repositoryId ?? PrimaryTeamRepositoryId;
  const options: RerouteOption[] = detail.members.flatMap((member) => {
    if (!teamCan(detail.room, member, "runner")) return [];
    return teamWorkerCandidates(member, now).flatMap((candidate) => {
      if (
        !candidate.assignedConnectionId ||
        candidate.assignedConnectionId === task.assignedConnectionId ||
        !repositoryWorkerAvailable(candidate, repositoryId, now, {
          requiredTool: task.requiredCheck,
        })
      ) {
        return [];
      }
      const shortId = candidate.assignedConnectionId.slice(0, 8);
      return [
        {
          assigneeId: member.id,
          connectionId: candidate.assignedConnectionId,
          label: `${member.name} · ${candidate.executor} (${shortId})`,
        },
      ];
    });
  });

  const selected = options.find((option) => option.connectionId === selectedConnectionId);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !selected) return;
    onReassign({
      assigneeId: selected.assigneeId,
      assignedConnectionId: selected.connectionId,
    });
    setSelectedConnectionId("");
  };

  return (
    <details className="mt-2 rounded border border-border/60 p-2 text-sm">
      <summary className="cursor-pointer font-medium">{t("reroute.summary")}</summary>
      <form className="mt-2 flex flex-col gap-2" onSubmit={handleSubmit}>
        <p className="text-xs text-muted">{t("reroute.notice")}</p>
        {options.length === 0 ? (
          <p className="text-xs text-muted">{t("reroute.empty")}</p>
        ) : (
          <>
            <label htmlFor={selectId} className="text-xs font-medium">
              {t("reroute.label")}
            </label>
            <select
              id={selectId}
              className="rounded border border-border bg-transparent px-2 py-1 text-sm"
              value={selected ? selected.connectionId : ""}
              disabled={busy}
              onChange={(event) => setSelectedConnectionId(event.target.value)}
            >
              <option value="">{t("reroute.placeholder")}</option>
              {options.map((option) => (
                <option key={option.connectionId} value={option.connectionId}>
                  {option.label}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="self-start rounded border border-border px-3 py-1 text-xs font-medium disabled:opacity-50"
              disabled={busy || !selected}
            >
              {t("reroute.submit")}
            </button>
          </>
        )}
      </form>
    </details>
  );
}
