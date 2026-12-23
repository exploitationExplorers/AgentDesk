import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowUpRight, ShieldCheck, Users } from "lucide-react";
import { readTeamIdentities, readTeamSessions, storeTeamSessions } from "../../team/team-api";

export function MemoryTeamScopeCard() {
  const { t } = useTranslation("settings");
  const navigate = useNavigate();
  const sessions = readTeamSessions();

  function openTeamRoom(roomId?: string, memberId?: string) {
    if (roomId) {
      const identities = readTeamIdentities();
      const target = identities.find(
        (item) => item.room.id === roomId && item.member.id === memberId,
      );
      if (!target) return;
      const rest = identities.filter(
        (item) => !(item.room.id === target.room.id && item.member.id === target.member.id),
      );
      storeTeamSessions([target, ...rest]);
    }
    void navigate({
      to: "/team",
      search: {},
      state: (previous) => ({ ...previous, commandRoomId: roomId, commandMemberId: memberId }),
    });
  }

  return (
    <section
      data-testid="memory-team-scope-panel"
      className="space-y-3 rounded-2xl border border-border bg-surface-2/45 p-4 text-xs"
    >
      <div className="flex items-start gap-2.5">
        <ShieldCheck size={16} className="mt-0.5 shrink-0 text-brand" />
        <div className="space-y-1">
          <h4 className="text-sm font-semibold text-fg">{t("memoryOs.scopeSwitch.teamTitle")}</h4>
          <p className="leading-5 text-muted">{t("memoryOs.scopeSwitch.teamBoundary")}</p>
        </div>
      </div>

      {sessions.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-border bg-surface/70 p-3">
          <span className="text-muted">{t("memoryOs.scopeSwitch.noTeamRooms")}</span>
          <button
            type="button"
            onClick={() => openTeamRoom()}
            className="inline-flex items-center gap-1 rounded-lg bg-brand px-3 py-1.5 font-semibold text-white"
          >
            <Users size={13} />
            {t("memoryOs.scopeSwitch.openTeamWorkspace")}
          </button>
        </div>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {sessions.map((session) => (
            <li
              key={`${session.room.id}:${session.member.id}`}
              className="flex items-center justify-between gap-2 rounded-xl border border-border bg-surface p-3"
            >
              <div className="min-w-0">
                <div className="truncate font-semibold text-fg">{session.room.name}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                  <span>{session.member.name}</span>
                  <span className="rounded border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-[10px]">
                    {t(
                      session.member.role === "owner"
                        ? "memoryOs.scopeSwitch.roleOwner"
                        : "memoryOs.scopeSwitch.roleMember",
                    )}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => openTeamRoom(session.room.id, session.member.id)}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border bg-surface-2/70 px-2.5 py-1.5 font-medium text-fg hover:bg-surface-2"
              >
                <span>{t("memoryOs.scopeSwitch.enterRoom")}</span>
                <ArrowUpRight size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
