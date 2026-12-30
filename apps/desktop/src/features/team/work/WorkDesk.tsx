import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  TeamWorkBoard,
  TeamWorkItem,
  teamWorkStage,
  workText,
  workReceivedAt,
  type TeamDetail,
  type TeamWorkDecision,
  type TeamWorkInput,
} from "@agentdesk/shared";
import { ClipboardList, Plus, RefreshCw } from "lucide-react";
import { Dialog } from "@agentdesk/ui";
import { useTranslation } from "react-i18next";
import { teamRequest, TeamHttpError } from "../team-api";
import { WorkForm } from "./WorkForm";
import { WorkReview } from "./WorkReview";
import "./work-desk.css";

type Props = { team: TeamDetail; token: string; openSop: (id: string) => void };
const path = "/operations/work";
type Change = { input: TeamWorkInput } | { id: string; decision: TeamWorkDecision };
const active = (item: TeamWorkItem) =>
  item.status === "scheduled"
    ? !!item.scheduledFor && Date.parse(item.scheduledFor) <= Date.now()
    : ![
        "completed",
        "finished",
        "cancelled",
        "conflicted",
        "rejected",
        "revoked",
        "failed",
        "blocked",
      ].includes(teamWorkStage(item));

export function WorkDesk(props: Props) {
  const { t } = useTranslation("team");
  const [open, toggle] = useState(false);
  return (
    <>
      <button type="button" className="btn-ghost work-launch" onClick={() => toggle(true)}>
        <ClipboardList size={15} aria-hidden />
        {t("work.title")}
      </button>
      <Dialog
        open={open}
        onOpenChange={toggle}
        closeLabel={t("page.close")}
        title={t("work.title")}
        description={t("work.sub")}
        className="w-[min(940px,94vw)]!"
      >
        {open && <Desk {...props} />}
      </Dialog>
    </>
  );
}

function Desk({ team, token, openSop }: Props) {
  const { t } = useTranslation("team", { keyPrefix: "work" });
  const client = useQueryClient();
  const [focus, select] = useState<string>();
  const [filter, setFilter] = useState<"all" | "time" | "waiting">("all");
  const key = ["team", team.room.id, team.me.id, "work", team.room.access?.revision ?? 0];
  const queue = useQuery({
    queryKey: key,
    gcTime: 0,
    retry: false,
    refetchInterval: 5000,
    queryFn: async ({ signal }) => {
      const page = TeamWorkBoard.parse(
        await teamRequest(path + "?dispatch=1", token, undefined, signal),
      );
      if (
        page.roomId !== team.room.id ||
        page.memberId !== team.me.id ||
        page.items.some((i) => i.roomId !== page.roomId)
      )
        throw Error();
      return page;
    },
  });
  const sync = async () => {
    await client.invalidateQueries({ queryKey: key });
  };
  const save = useMutation({
    mutationFn: async (change: Change) => {
      const body = "input" in change ? change.input : change.decision;
      const endpoint = "input" in change ? path : path + "/" + change.id + "/decision";
      const item = TeamWorkItem.parse(await teamRequest(endpoint, token, body));
      if (item.roomId !== team.room.id || ("id" in change && change.id !== item.id)) throw Error();
      return item;
    },
    onSuccess: async (item) => {
      await sync();
      setFilter("all");
      select(item.id);
    },
    onError: sync,
    retry: false,
    gcTime: 0,
  });
  const error = save.error instanceof TeamHttpError ? save.error.serverMessage : "";
  const failure = error?.startsWith("TEAM_RANK_")
    ? t("rankError")
    : error === "TEAM_WORK_CHANGED"
      ? t("changed")
      : t("fail");
  if (queue.isError)
    return (
      <div role="alert" className="flex items-center gap-2">
        {t("fail")}
        <button onClick={() => void queue.refetch()}>{t("refresh")}</button>
      </div>
    );
  const board = queue.data;
  if (!board) return <p role="status">{t("load")}</p>;
  const items = board.items.filter(
    (item) =>
      filter === "all" || (filter === "waiting" ? active(item) : item.status === "scheduled"),
  );
  if (filter === "time")
    items.sort((a, b) => (a.scheduledFor ?? "").localeCompare(b.scheduledFor ?? ""));
  const current = focus === "new" ? undefined : (items.find((i) => i.id === focus) ?? items[0]);
  function choose(id?: string) {
    if (!save.isPending) {
      save.reset();
      select(id);
    }
  }
  return (
    <div className="ops-desk">
      <aside>
        <div className="ops-toolbar">
          <button className="ops-solid" onClick={() => choose("new")}>
            <Plus aria-hidden size={16} />
            {t("fresh")}
          </button>
          <button aria-label={t("refresh")} onClick={() => void sync()}>
            <RefreshCw size={15} />
          </button>
        </div>
        <div className="ops-tabs">
          {(["all", "waiting", "time"] as const).map((f) => (
            <button
              key={f}
              aria-pressed={filter === f}
              disabled={save.isPending}
              onClick={() => {
                setFilter(f);
                choose();
              }}
            >
              {t(f)}
            </button>
          ))}
        </div>
        <div className="ops-list">
          {!items.length && <p>{t("empty")}</p>}
          {items.map((item) => (
            <button
              key={item.id}
              aria-pressed={item.id === current?.id}
              onClick={() => choose(item.id)}
            >
              <span>
                <b>{t(`kind.${item.job.kind}`)}</b>
                <small>{t(`status.${teamWorkStage(item)}`)}</small>
              </span>
              <span className="truncate">{workText(item.job)}</span>
              {workReceivedAt(board, item) && <small>{t("dispatch.taken")}</small>}
              {item.scheduledFor && <small>{new Date(item.scheduledFor).toLocaleString()}</small>}
            </button>
          ))}
        </div>
      </aside>
      <div
        className="ops-sheet"
        onFocusCapture={() => {
          if (!focus) select(current?.id ?? "new");
        }}
      >
        {save.isError && (
          <p className="ops-failure" role="alert">
            {failure}
          </p>
        )}
        {current ? (
          <WorkReview
            key={[
              team.room.id,
              team.me.id,
              team.room.access?.revision,
              current.id,
              current.revision,
            ].join(":")}
            {...{ board, team, token, openSop, sync }}
            item={current}
            busy={save.isPending}
            act={(decision) => save.mutate({ id: current.id, decision })}
          />
        ) : (
          <WorkForm
            key={[board.roomId, board.memberId, board.allowed.join(","), board.rank].join(":")}
            token={token}
            policy={team.room.access?.revision ?? 0}
            board={board}
            busy={save.isPending}
            submit={(input) => save.mutate({ input })}
          />
        )}
      </div>
    </div>
  );
}
