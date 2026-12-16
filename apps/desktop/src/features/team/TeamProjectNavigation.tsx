import type { MouseEventHandler } from "react";
import { ClipboardList, Plus, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TeamSession } from "@agentdesk/shared";

interface TeamProjectNavigationProps {
  sessions: TeamSession[];
  selectedRoomId: string;
  onSelectRoom: (roomId: string) => void;
  onOpenDiscussion: () => void;
  onOpenTasks: () => void;
  onCreate: MouseEventHandler<HTMLButtonElement>;
  onJoin: () => void;
}

export function TeamProjectNavigation({
  sessions,
  selectedRoomId,
  onSelectRoom,
  onOpenDiscussion,
  onOpenTasks,
  onCreate,
  onJoin,
}: TeamProjectNavigationProps) {
  const { t } = useTranslation("team");
  return (
    <>
      <aside className="cc-rail" aria-label={t("page.teamNavigation")}>
        <button className="cc-rail-item" onClick={onOpenDiscussion}>
          <Users />
          <span>{t("page.discussion")}</span>
        </button>
        <button className="cc-rail-item" onClick={onOpenTasks}>
          <ClipboardList />
          <span>{t("page.tasks")}</span>
        </button>
        <button className="cc-rail-item" onClick={onCreate}>
          <Plus />
          <span>{t("page.newProject")}</span>
        </button>
      </aside>
      <aside className="cc-sidebar team-sidebar">
        <div className="cc-sidebar-heading">
          <h1>{t("page.projectRooms")}</h1>
        </div>
        <div className="team-sidebar-actions">
          <button className="cc-outline-button" onClick={onCreate}>
            <Plus size={16} />
            {t("page.createProject")}
          </button>
          <button className="cc-text-button" onClick={onJoin}>
            {t("page.joinWithInvite")}
          </button>
        </div>
        <div className="cc-sidebar-scroll">
          {sessions.map((item) => (
            <button
              key={item.room.id}
              className={`cc-room-item flex items-center gap-2 text-left ${selectedRoomId === item.room.id ? "is-selected" : ""}`}
              onClick={() => onSelectRoom(item.room.id)}
            >
              <span className="cc-room-icon">
                <Users size={20} />
              </span>
              <span className="grid min-w-0 gap-1">
                <b className="truncate">{item.room.name}</b>
                <small className="truncate text-muted">
                  {item.member.name} · {t("page.teamProject")}
                </small>
              </span>
            </button>
          ))}
          {!sessions.length ? <p className="team-muted team-pad">{t("page.emptyRooms")}</p> : null}
        </div>
      </aside>
    </>
  );
}

export function TeamProjectStart({
  onCreate,
  onJoin,
}: Pick<TeamProjectNavigationProps, "onCreate" | "onJoin">) {
  const { t } = useTranslation("team");
  return (
    <div className="cc-empty-state">
      <h1>{t("page.emptyTitle")}</h1>
      <div className="cc-pair-card">
        <h2>{t("page.emptyHeading")}</h2>
        <p>{t("page.emptyDescription")}</p>
        <button className="cc-primary" onClick={onCreate}>
          {t("page.createRoom")}
        </button>
        <button className="cc-text-button" onClick={onJoin}>
          {t("page.haveInvite")}
        </button>
      </div>
    </div>
  );
}
