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
  TeamProjectTodos,
  TeamTodoGroup,
  TeamTodoPageSize,
  type TeamDetail,
  type TeamProjectTodo,
} from "@agentdesk/shared";
import { teamRequest } from "../team-api";
import "./project-inbox.css";

type Props = { team: TeamDetail; token: string; locate: (item: TeamProjectTodo) => void };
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

export function ProjectInbox({ team, token, locate }: Props) {
  const { t } = useTranslation("team", { keyPrefix: "projectTodos" });
  const closeLabel = useTranslation("team").t("page.close");
  const [open, setOpen] = useState(false);
  const [filter, select] = useState<Filter>("all");
  const [offset, page] = useState(0);
  const { room, me } = team;
  const revision = room.access?.revision ?? 0;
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
          change("all");
          setOpen(true);
        }}
      >
        <Inbox size={15} aria-hidden />
        {t("title")}
        {total !== undefined && <span>{total}</span>}
      </button>
      {open && (
        <Dialog
          open
          title={t("title")}
          description={t("hint")}
          closeLabel={closeLabel}
          onOpenChange={setOpen}
          className="project-inbox"
        >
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
                  <TodoRow
                    key={item.source + item.id}
                    item={item}
                    open={() => {
                      setOpen(false);
                      locate(item);
                    }}
                  />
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
        </Dialog>
      )}
    </>
  );
}
