import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ArchiveRestore,
  ArrowRight,
  BadgeCheck,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Inbox,
  RefreshCw,
  Stamp,
} from "lucide-react";
import { Dialog } from "@agentdesk/ui";
import {
  teamCan,
  TeamProjectTodos,
  TeamTodoGroup,
  TeamTodoPageSize,
  type TeamDetail,
  type TeamProjectTodo,
} from "@agentdesk/shared";
import { teamRequest } from "../team-api";
import { GovernanceDialog } from "./GovernanceDialog";
import "./project-inbox.css";
import { useReviewLinks } from "../reviews/MemoryReviewCenter";
import { RepairFollowUp } from "./RepairFollowUp";

type Props = {
  team: TeamDetail;
  token: string;
  locateMessage: (id: string) => void;
  locate: (item: TeamProjectTodo) => void;
};
type Filter = "all" | TeamTodoGroup;
const filters: Filter[] = ["all", ...TeamTodoGroup.options];
const icons = {
  approval: Stamp,
  review: BadgeCheck,
  exception: CircleAlert,
  unresolved: ArchiveRestore,
};
const operationTitles = {
  "project.goal.update": "operationGoal",
  "record.order.update": "operationOrder",
  "record.image.update": "operationImage",
} as const;

function TodoRow({ item, open }: { item: TeamProjectTodo; open: () => void }) {
  const { t, i18n } = useTranslation("team", { keyPrefix: "projectTodos" });
  const Icon = icons[item.group];
  const title =
    item.source === "task"
      ? item.title
      : item.source === "operation"
        ? t(operationTitles[item.tool])
        : item.source === "sop"
          ? (item.title ?? t("sop"))
          : t("reply", { agent: item.agent ?? t("agent"), version: item.version });
  const subtitle =
    item.source === "task"
      ? t(`states.task_${item.state}`)
      : item.source === "sop"
        ? t(`states.sop_${item.state}`)
        : item.source === "operation"
          ? t(`states.operation_${item.state}`)
          : t(`states.reply_${item.state}`);
  return (
    <button type="button" className="todo-row" data-tone={item.group} onClick={open}>
      <span className="todo-mark">
        <Icon size={19} aria-hidden />
      </span>
      <span className="todo-text">
        <strong>{title}</strong>
        <small>
          {subtitle} · {item.id.slice(0, 6)}
        </small>
      </span>
      <time dateTime={item.at}>
        {new Date(item.at).toLocaleString(i18n.language, {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })}
      </time>
      <ArrowRight size={15} aria-hidden />
    </button>
  );
}

export function ProjectInbox({ team, token, locate, locateMessage }: Props) {
  const { t } = useTranslation("team", { keyPrefix: "projectTodos" });
  const closeLabel = useTranslation("team").t("page.close");
  const [follow, selectFollow] = useState<string>();
  const { t: label } = useTranslation("team", { keyPrefix: "repairs" });
  const [open, setOpen] = useState(false);
  const [govern, openGovernance] = useState(false);
  const { t: gov } = useTranslation("governance");
  const [filter, select] = useState<Filter>("all");
  const [offset, page] = useState(0);
  const { room, me } = team;
  const revision = room.access?.revision ?? 0;
  const authorized = teamCan(room, me, "knowledge") && teamCan(room, me, "plan");
  const link = useReviewLinks({ team, token }, !!follow && open);
  const query = useQuery({
    queryKey: ["team", room.id, me.id, revision, "project-todos", open, filter, offset],
    gcTime: 0,
    staleTime: 0,
    refetchInterval: open ? 5000 : 30000,
    refetchIntervalInBackground: false,
    retry: false,
    networkMode: "always",
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ offset: String(offset) });
      if (filter !== "all") params.set("group", filter);
      const data = TeamProjectTodos.parse(
        await teamRequest<unknown>(
          `/project-todos?${params}`,
          token,
          undefined,
          AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        ),
      );
      if (
        data.roomId !== room.id ||
        data.memberId !== me.id ||
        data.accessRevision !== revision ||
        data.offset !== offset ||
        data.items.some((item) => filter !== "all" && item.group !== filter)
      )
        throw new Error("TEAM_TODO_SCOPE");
      return data;
    },
  });
  const data = query.isSuccess && query.isFetchedAfterMount ? query.data : undefined;
  const total = data && Object.values(data.counts).reduce((a, b) => a + b, 0);
  const count = filter === "all" ? total : data?.counts[filter];
  const change = (selected: Filter) => {
    select(selected);
    page(0);
  };
  return (
    <>
      <button
        type="button"
        className="btn-ghost todo-trigger"
        aria-haspopup="dialog"
        aria-label={t("title")}
        onClick={() => {
          selectFollow(undefined);
          change("all");
          setOpen(true);
        }}
      >
        <Inbox size={15} aria-hidden />
        {t("title")}
        {total !== undefined && <span>{total}</span>}
      </button>
      {govern && authorized ? (
        <GovernanceDialog token={token} close={() => openGovernance(false)} />
      ) : (
        open && (
          <Dialog
            open
            title={follow ? label(follow === "history" ? "history" : "title") : t("title")}
            description={follow ? label("subtitle") : t("hint")}
            closeLabel={closeLabel}
            onOpenChange={setOpen}
            className="project-inbox"
          >
            {follow ? (
              <RepairFollowUp
                key={follow}
                roomId={room.id}
                token={token}
                scope={["team", room.id, me.id, revision]}
                replyId={follow}
                review={link(follow, true)}
                back={() => selectFollow(undefined)}
                select={selectFollow}
                changed={() => void query.refetch()}
                source={() => {
                  setOpen(false);
                  locateMessage(follow);
                }}
              />
            ) : (
              <>
                <div className="todo-tools">
                  <div className="todo-segments" role="group" aria-label={t("title")}>
                    {filters.map((id) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={filter === id}
                        onClick={() => change(id)}
                      >
                        {t(id)}
                        <span>{id === "all" ? total : data?.counts[id]}</span>
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="todo-reload"
                    aria-label={t("refresh")}
                    disabled={query.isFetching}
                    onClick={() => void query.refetch()}
                  >
                    <RefreshCw size={16} aria-hidden />
                  </button>
                </div>
                {query.isError ? (
                  <p className="todo-notice" role="alert">
                    {t("error")}
                  </p>
                ) : !data ? (
                  <p className="todo-notice" role="status">
                    {t("loading")}
                  </p>
                ) : (
                  <>
                    <div className="todo-list" key={filter + offset}>
                      {data.items.map((item) => (
                        <div
                          key={item.source + item.id}
                          className={item.group === "unresolved" ? "rf-line" : undefined}
                        >
                          <TodoRow
                            item={item}
                            open={() => {
                              setOpen(false);
                              locate(item);
                            }}
                          />
                          {item.group === "unresolved" && (
                            <button className="rf-follow" onClick={() => selectFollow(item.id)}>
                              {label("follow")}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                    {!data.items.length && (
                      <p className="todo-notice" role="status">
                        <CheckCheck size={24} aria-hidden />
                        {t(total ? "empty" : "clear")}
                      </p>
                    )}
                    {count !== undefined && (offset > 0 || count > TeamTodoPageSize) && (
                      <div className="todo-pages">
                        <button
                          aria-label={t("prev")}
                          disabled={!offset}
                          onClick={() => page(Math.max(0, offset - TeamTodoPageSize))}
                        >
                          <ChevronLeft size={16} />
                        </button>
                        {data.items.length > 0 &&
                          t("page", { from: offset + 1, to: offset + data.items.length, count })}
                        <button
                          aria-label={t("next")}
                          disabled={offset + TeamTodoPageSize >= count}
                          onClick={() => page(offset + TeamTodoPageSize)}
                        >
                          <ChevronRight size={16} />
                        </button>
                      </div>
                    )}
                  </>
                )}
                {authorized && (
                  <button type="button" className="rf-history" onClick={() => openGovernance(true)}>
                    {gov("inbox")}
                    <ChevronRight size={14} aria-hidden />
                  </button>
                )}
                <button
                  type="button"
                  className="rf-history"
                  onClick={() => selectFollow("history")}
                >
                  {label("history")} <ChevronRight size={14} />
                </button>
              </>
            )}
          </Dialog>
        )
      )}
    </>
  );
}
