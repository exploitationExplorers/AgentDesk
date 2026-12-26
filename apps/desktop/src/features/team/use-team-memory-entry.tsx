import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { teamCan, type TeamSession } from "@agentdesk/shared";
import { TeamMemoryGraph } from "./TeamMemoryGraph";
import type { useTeamProjectView } from "./use-team-project-view";
import type { useTeamRoomData } from "./use-team-room-data";

interface MemoryEntry {
  session?: TeamSession;
  detail: ReturnType<typeof useTeamRoomData>["detail"];
  revoked: boolean;
  memoryOnly?: boolean;
  view: ReturnType<typeof useTeamProjectView>;
}
export function useTeamMemoryEntry({ session, detail, revoked, memoryOnly, view }: MemoryEntry) {
  const { t } = useTranslation("workbench");
  const { tab, setTab, locateMessage } = view;
  const protectedView = memoryOnly || !!view.memory || tab === "knowledge";
  const data =
    revoked || (protectedView && (!detail.isFetchedAfterMount || detail.isError))
      ? undefined
      : detail.data;

  const canManageKnowledge = !!data && teamCan(data.room, data.me, "knowledge");
  useEffect(() => {
    if (view.memory && (revoked || detail.isError || (data && !canManageKnowledge)))
      setTab(memoryOnly ? "knowledge" : "access");
    else if (!memoryOnly && data && tab === "knowledge" && !canManageKnowledge) setTab("access");
  }, [data, tab, canManageKnowledge, setTab, memoryOnly, view.memory, revoked, detail.isError]);

  const panel = () => {
    if (!memoryOnly || !session || tab !== "knowledge") return null;

    if (!data || !canManageKnowledge)
      return (
        <div className="orbit-mist" role="status">
          {detail.isPending && !revoked ? (
            t("orbit.loading")
          ) : (
            <>
              {t("orbit.denied")}{" "}
              <button type="button" onClick={() => void detail.refetch()}>
                {t("orbit.retry")}
              </button>
            </>
          )}
        </div>
      );
    return (
      <TeamMemoryGraph
        key={[data.room.id, data.me.id, data.room.access?.revision].join(":")}
        team={data}
        token={session.token}
        memberId={data.me.id}
        roomId={data.room.id}
        locateMessage={locateMessage}
        restore={view.memory}
      />
    );
  };

  const back = tab === "chat" && view.memory && canManageKnowledge && !detail.isError && (
    <button
      type="button"
      className="orbit-back"
      data-testid="memory-return"
      onClick={async () => {
        const fresh = await detail.refetch();
        if (fresh.isSuccess && teamCan(fresh.data.room, fresh.data.me, "knowledge"))
          view.returnToMemory();
      }}
    >
      {t("orbit.back")}
    </button>
  );
  return { data, canManageKnowledge, panel: panel(), back };
}
