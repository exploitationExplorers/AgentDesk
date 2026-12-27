import { useMutation } from "@tanstack/react-query";
import { TeamMemoryGraph } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";
import { Orbit } from "lucide-react";
import { teamRequest } from "../team-api";
import type { MemoryBookmark } from "../use-team-project-view";

export type LocateLesson = (node: NonNullable<MemoryBookmark["selected"]>) => void;

export function SopMemoryLink({
  entryId,
  roomId,
  token,
  locate,
}: {
  entryId: string;
  roomId: string;
  token: string;
  locate: LocateLesson;
}) {
  const { t } = useTranslation("team", { keyPrefix: "automations.lessons" });
  const find = useLocateLesson(entryId, roomId, token);
  return (
    <>
      <button
        className="sop-orbit-link sop-memory-link"
        data-testid="sop-memory"
        disabled={find.isPending}
        onClick={() => find.mutate(undefined, { onSuccess: locate })}
      >
        <Orbit size={15} />
        {t("memory")}
      </button>
      {find.isError && <span role="alert">{t("missing")}</span>}
    </>
  );
}

export function useLocateLesson(entryId: string, roomId: string, token: string) {
  return useMutation({
    retry: false,
    gcTime: 0,
    mutationFn: async () => {
      const graph = TeamMemoryGraph.parse(
        await teamRequest<unknown>(
          `/memory/graph?environment=development&focusEntryId=${encodeURIComponent(entryId)}`,
          token,
        ),
      );
      const node = graph.nodes.find((n) => n.kind === "experience" && n.id === `entry:${entryId}`);
      if (!node || graph.roomId !== roomId || graph.environment !== "development" || graph.asOf)
        throw new Error("TEAM_SOP_EXPERIENCE_MISSING");
      const { id, version, recordedAt } = node;
      return { id, version, recordedAt };
    },
  });
}
