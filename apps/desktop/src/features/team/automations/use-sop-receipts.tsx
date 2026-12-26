import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ChevronRight, LockKeyhole } from "lucide-react";
import { TeamSopReceiptIndex, teamCan, type TeamDetail, type TeamMessage } from "@agentdesk/shared";
import { teamRequest } from "../team-api";
import { SopChatCard } from "./SopChatCard";
import { SopMemoryLink, type LocateLesson } from "./SopMemoryLink";
import "./sop-orbit.css";

export function useSopReceipts(
  team: TeamDetail,
  token: string,
  open: (id: string) => void,
  locate: LocateLesson,
) {
  const { t } = useTranslation("team", { keyPrefix: "automations" });
  const { room, me, messages } = team;
  const canRead = teamCan(room, me, "testImport");
  const groups = useMemo(() => {
    const runs = new Map<string, TeamMessage[]>();
    for (const m of messages) {
      if (m.authorKind !== "system" || !m.sopReceipt || m.roomId !== room.id) continue;
      const id = m.sopReceipt.runId;
      const events = runs.get(id) ?? [];
      events.push(m);
      runs.set(id, events);
    }
    return runs;
  }, [messages, room.id]);
  const seq = messages.findLast((m) => m.authorKind === "system" && m.sopReceipt)?.seq;
  const query = useQuery({
    queryKey: ["team", room.id, me.id, room.access?.revision, "sop-receipts", seq],
    enabled: canRead && groups.size > 0,
    gcTime: 0,
    retry: false,
    refetchInterval: 8000,
    queryFn: async ({ signal }) => {
      const result = TeamSopReceiptIndex.parse(
        await teamRequest<unknown>("/automations/receipts", token, undefined, signal),
      );
      if (result.roomId !== room.id) throw new Error("TEAM_SOP_ROOM_MISMATCH");
      return result;
    },
  });
  const entries = useMemo(() => new Map(query.data?.items.map((i) => [i.runId, i])), [query.data]);
  return (message: TeamMessage) => {
    const receipt = message.sopReceipt;
    if (message.authorKind !== "system" || !receipt) return;
    const { runId, status, done, revision } = receipt;
    const events = groups.get(runId);
    if (events?.at(-1)?.id !== message.id) return null;
    const item = canRead && !query.isError ? entries.get(runId) : undefined;
    const expired = canRead && query.isSuccess && (!item || item.expired);
    const error = query.isError || !!(item && item.revision < revision);
    const available = item && !error && !expired;
    const label =
      status === "paused"
        ? t(done === 1 ? "reviewPending" : "ownerPending")
        : t(`runStatus.${status}`);
    return (
      <div
        className="sop-orbit-wrap"
        key={runId}
        id={`team-message-${message.id}`}
        tabIndex={-1}
        data-expired={expired}
      >
        <SopChatCard
          title={t("lessons.ticket")}
          status={label}
          steps={[t("lessons.inspect"), t("lessons.review"), t("lessons.sign")]}
          done={done}
          blocked={["cancelled", "failed", "interrupted"].includes(status)}
        >
          <div className="sop-orbit-actions">
            <span className="sop-orbit-id">#{runId.slice(0, 8)}</span>
            {item?.lessonStatus && (
              <span className="sop-orbit-badge">{t(`lessons.${item.lessonStatus}`)}</span>
            )}
            {item?.entryId && item.lessonStatus === "approved" && (
              <SopMemoryLink {...{ token, locate }} roomId={room.id} entryId={item.entryId} />
            )}
            <button
              className="sop-orbit-link"
              data-testid="sop-open"
              disabled={!available}
              onClick={() => open(runId)}
            >
              {!canRead ? (
                <>
                  <LockKeyhole size={14} />
                  {t("lessons.locked")}
                </>
              ) : expired ? (
                t("lessons.expired")
              ) : error ? (
                t("lessons.error")
              ) : !item ? (
                t("loading")
              ) : (
                <>
                  {t(item.revision > revision ? "lessons.updated" : "lessons.open")}
                  <ChevronRight size={15} />
                </>
              )}
            </button>
          </div>
          <details className="sop-orbit-log">
            <summary>
              {t("lessons.audit")} · {events.length}
            </summary>
            {events.map((event) => (
              <div key={event.id}>{event.content}</div>
            ))}
          </details>
        </SopChatCard>
      </div>
    );
  };
}
