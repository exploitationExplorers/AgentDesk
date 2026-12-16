import type { TeamDetail } from "@agentdesk/shared";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { TeamTaskCard } from "./TeamTaskCard";

interface TaskPanelProps {
  data: TeamDetail;
  token: string;
  busy: boolean;
  mutate: (request: { path: string; body: unknown }) => void;
  locateMessage: (id: string) => void;
  onAssign: () => void;
}

export function TeamTaskPanel({
  data,
  token,
  busy,
  mutate,
  locateMessage,
  onAssign,
}: TaskPanelProps) {
  const { t } = useTranslation("team");
  const owner = data.me.role === "owner";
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
      {!data.tasks.length ? <p className="team-muted">{t("page.emptyTasks")}</p> : null}
      {data.tasks.map((item) => (
        <TeamTaskCard
          onLocateSource={locateMessage}
          key={item.id}
          task={item}
          token={token}
          detail={data}
          busy={busy}
          control={(controlAction) =>
            mutate({
              path: `/tasks/${item.id}/control`,
              body: { action: controlAction },
            })
          }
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
