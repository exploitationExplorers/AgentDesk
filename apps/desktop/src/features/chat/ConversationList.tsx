import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  Archive,
  FolderPlus,
  MessageSquarePlus,
  MoreHorizontal,
  Pin,
  Search,
  Settings2,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Conversation, ConversationGroup, ConversationPatch } from "@agentdesk/shared";
import {
  AnimatePresence,
  Button,
  Dialog,
  Input,
  Select,
  cn,
  listItemVariants,
  motion,
} from "@agentdesk/ui";
import { api } from "../../lib/api";
import { timeAgo } from "../../lib/format";
import { useSuperbench } from "../../stores/superbench";
import { toast } from "../../lib/toast";
import { conversationsApi } from "./conversations-api";
import { ConversationEditor, GroupEditor } from "./ConversationDialogs";

export function ConversationList({ activeId }: { activeId?: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [archived, setArchived] = useState(false);
  const [groupId, setGroupId] = useState("");
  const [editing, setEditing] = useState<Conversation | null>(null);
  const [groupEditor, setGroupEditor] = useState<ConversationGroup | "new" | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const groups = useQuery({ queryKey: ["conversation-groups"], queryFn: conversationsApi.groups });
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects });
  const approvals = useQuery({
    queryKey: ["approvals", "pending"],
    queryFn: () => api.approvals("pending"),
  });
  const waiting = new Set(approvals.data?.map((approval) => approval.conversationId));
  const conversations = useQuery({
    queryKey: ["conversations", { search: query, archived, groupId }],
    queryFn: () =>
      conversationsApi.list({
        search: query,
        archived: archived ? "archived" : "active",
        groupId: groupId || undefined,
      }),
  });

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 200);
    return () => clearTimeout(timer);
  }, [search]);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["conversations"] }),
      queryClient.invalidateQueries({ queryKey: ["conversation", activeId] }),
      queryClient.invalidateQueries({ queryKey: ["conversation-state", activeId] }),
      queryClient.invalidateQueries({ queryKey: ["session-workbench", activeId] }),
    ]);
  };
  const patch = useMutation({
    mutationFn: ({ id, value }: { id: string; value: ConversationPatch }) =>
      conversationsApi.patch(id, value),
    onSuccess: async () => {
      setEditing(null);
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: conversationsApi.remove,
    onSuccess: async (_, id) => {
      setEditing(null);
      if (id === activeId) void navigate({ to: "/", search: {} });
      await refresh();
    },
  });
  const clearAll = useMutation({
    mutationFn: (ids: string[]) => conversationsApi.clear(ids),
    onSuccess: async (result) => {
      setConfirmClear(false);
      const deleted = new Set(result.deleted);
      queryClient.setQueriesData<Conversation[]>({ queryKey: ["conversations"] }, (current) =>
        current?.filter((item) => !deleted.has(item.id)),
      );
      if (activeId && deleted.has(activeId)) void navigate({ to: "/", search: {} });
      await refresh();
      if (!result.deleted.length && result.skipped.length) {
        toast(result.skipped[0]?.reason || "清空失败", { tone: "danger" });
        return;
      }
      toast(
        result.skipped.length
          ? `已清空 ${result.deleted.length} 个会话，${result.skipped.length} 个未删除：${result.skipped[0]?.reason ?? ""}`
          : `已清空 ${result.deleted.length} 个会话`,
        { tone: result.skipped.length ? "warning" : "success" },
      );
    },
    onError: (error: Error) => toast(error.message || "清空失败", { tone: "danger" }),
  });
  const clearableIds = useMemo(
    () => (conversations.data ?? []).map((item) => item.id),
    [conversations.data],
  );
  const sections = useMemo(() => {
    const list = conversations.data ?? [];
    const result = [{ id: "pinned", name: "置顶", items: list.filter((item) => item.pinned) }];
    const unpinned = list.filter((item) => !item.pinned);
    if (groupId || query)
      result.push({ id: "results", name: query ? "搜索结果" : "会话", items: unpinned });
    else {
      for (const group of groups.data ?? [])
        result.push({
          id: group.id,
          name: group.name,
          items: unpinned.filter((item) => item.groupId === group.id),
        });
      result.push({
        id: "ungrouped",
        name: "未分组",
        items: unpinned.filter(
          (item) =>
            !item.groupId || !(groups.data ?? []).some((group) => group.id === item.groupId),
        ),
      });
    }
    return result.filter((section) => section.items.length > 0);
  }, [conversations.data, groups.data, groupId, query]);
  const error = conversations.error ?? groups.error ?? patch.error ?? remove.error;

  return (
    <aside
      className="chat-history flex w-[252px] shrink-0 flex-col border-r border-border/80 bg-surface/65 backdrop-blur-xl"
      aria-label="会话列表"
    >
      <div className="flex flex-col gap-2.5 px-3.5 pb-3 pt-3.5">
        <div className="flex min-h-8 items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-[13.5px] font-semibold tracking-tight">对话</h2>
            <span className="rounded-md bg-surface-2 px-1.5 py-0.5 text-[10px] tabular-nums text-muted">
              {conversations.data?.length ?? 0}
            </span>
          </div>
          <Button
            variant="primary"
            size="sm"
            className="h-7.5 rounded-lg px-2.5 text-[12px]"
            onClick={() => void navigate({ to: "/", search: {} })}
          >
            <MessageSquarePlus className="h-3.5 w-3.5" strokeWidth={1.75} />
            新对话
          </Button>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle" />
          <Input
            aria-label="搜索会话"
            placeholder="搜索标题或正文"
            value={search}
            maxLength={200}
            onChange={(event) => setSearch(event.target.value)}
            className="h-8 rounded-lg border-border/70 bg-surface-2/75 pl-8 text-xs shadow-none focus:border-brand/45 focus:bg-surface"
          />
        </div>
        <div className="flex items-center gap-1">
          <Select
            aria-label="筛选会话分组"
            value={groupId}
            onChange={(event) => setGroupId(event.target.value)}
            className="h-7.5 min-w-0 flex-1 rounded-lg border-border/70 bg-surface-2/65 px-2 text-[11.5px] shadow-none"
          >
            <option value="">全部分组</option>
            <option value="ungrouped">未分组</option>
            {(groups.data ?? []).map((group) => (
              <option key={group.id} value={group.id}>
                {group.name}
              </option>
            ))}
          </Select>
          <button
            type="button"
            aria-label="新建会话分组"
            title="新建分组"
            className="grid h-7.5 w-7.5 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-fg"
            onClick={() => setGroupEditor("new")}
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
          {groupId && groupId !== "ungrouped" ? (
            <button
              type="button"
              aria-label="管理当前分组"
              title="管理分组"
              className="grid h-7.5 w-7.5 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-fg"
              onClick={() =>
                setGroupEditor(groups.data?.find((group) => group.id === groupId) ?? null)
              }
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-pressed={archived}
            onClick={() => setArchived((value) => !value)}
            className={cn(
              "flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2 text-[11.5px] transition-colors",
              archived ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2/70 hover:text-fg",
            )}
          >
            <Archive className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {archived ? "正在查看已归档 · 返回会话" : "查看已归档"}
            </span>
          </button>
          {!archived ? (
            <button
              type="button"
              aria-label="一键清空会话"
              title="一键清空"
              disabled={!clearableIds.length || clearAll.isPending}
              onClick={() => setConfirmClear(true)}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-danger disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto border-t border-border/60 px-2 py-2.5">
        {error ? (
          <p role="alert" className="px-2 py-2 text-xs text-danger">
            {error.message}
          </p>
        ) : null}
        {conversations.isLoading ? (
          <p className="px-2 py-3 text-xs text-subtle">正在加载会话…</p>
        ) : null}
        {!conversations.isLoading && !conversations.error && sections.length === 0 ? (
          <p className="px-2 py-4 text-xs leading-5 text-subtle">
            {query ? "没有找到匹配的会话" : archived ? "还没有归档会话" : "这里会保存你的对话"}
          </p>
        ) : null}
        {sections.map((section) => (
          <section key={section.id} aria-label={section.name} className="mb-3">
            <h2 className="px-2.5 pb-1 pt-0.5 text-[10.5px] font-medium tracking-wider text-subtle">
              {section.name === "未分组" && !groupId && !query ? "最近" : section.name}
            </h2>
            <AnimatePresence initial={false}>
              {section.items.map((conversation) => (
                <motion.div
                  key={conversation.id}
                  layout="position"
                  variants={listItemVariants}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  className={cn(
                    "group relative isolate mb-0.5 flex items-center gap-1 overflow-hidden rounded-lg border border-transparent transition-colors",
                    conversation.id === activeId
                      ? "border-brand/20 bg-brand/10 text-fg"
                      : "text-muted hover:bg-surface-2/75 hover:text-fg",
                  )}
                >
                  <button
                    type="button"
                    title="点击打开；按住 ⌘ / Ctrl 点击分屏对照"
                    onClick={(event) => {
                      if (event.metaKey || event.ctrlKey) {
                        event.preventDefault();
                        useSuperbench.getState().setSplitConversationId(conversation.id);
                        toast(`已分屏打开「${conversation.title}」`, { tone: "info" });
                        return;
                      }
                      void navigate({ to: "/", search: { c: conversation.id } });
                    }}
                    className="min-w-0 flex-1 px-2.5 py-2 text-left"
                    aria-current={conversation.id === activeId ? "page" : undefined}
                  >
                    <span className="flex items-center gap-1.5 text-[12.5px] font-medium">
                      {conversation.pinned ? <Pin className="h-3 w-3 shrink-0 text-brand" /> : null}
                      <span className="truncate">{conversation.title}</span>
                      {waiting.has(conversation.id) ? (
                        <span className="ml-auto shrink-0 rounded bg-brand/15 px-1.5 py-0.5 text-[10px] font-medium text-brand">
                          待回复
                        </span>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] font-normal text-subtle">
                      {projects.data?.find((project) => project.id === conversation.projectId)
                        ?.name ?? timeAgo(conversation.updatedAt)}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`管理会话：${conversation.title}`}
                    title="管理会话"
                    className="mr-1 rounded-md p-1 text-subtle opacity-0 transition-opacity hover:bg-surface hover:text-fg focus-visible:opacity-100 group-hover:opacity-100"
                    onClick={() => {
                      patch.reset();
                      remove.reset();
                      setEditing(conversation);
                    }}
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </button>
                </motion.div>
              ))}
            </AnimatePresence>
          </section>
        ))}
      </div>
      {editing ? (
        <ConversationEditor
          key={editing.id}
          conversation={editing}
          groups={groups.data ?? []}
          projects={projects.data ?? []}
          onClose={() => setEditing(null)}
          onSave={(value) => patch.mutate({ id: editing.id, value })}
          onDelete={() => remove.mutate(editing.id)}
          pending={patch.isPending || remove.isPending}
          error={patch.error ?? remove.error}
        />
      ) : null}
      {groupEditor ? (
        <GroupEditor
          key={typeof groupEditor === "string" ? groupEditor : groupEditor.id}
          group={groupEditor}
          onClose={() => setGroupEditor(null)}
          onSaved={async (removedId) => {
            if (removedId === groupId) setGroupId("");
            setGroupEditor(null);
            await queryClient.invalidateQueries({ queryKey: ["conversation-groups"] });
            await refresh();
          }}
        />
      ) : null}
      {confirmClear ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !clearAll.isPending) setConfirmClear(false);
          }}
          title="一键清空会话"
          description={`将永久删除当前列表中的 ${clearableIds.length} 个会话及其消息，此操作不可恢复。`}
          footer={
            <>
              <Button
                variant="ghost"
                disabled={clearAll.isPending}
                onClick={() => setConfirmClear(false)}
              >
                取消
              </Button>
              <Button
                variant="danger"
                loading={clearAll.isPending}
                disabled={!clearableIds.length || clearAll.isPending}
                onClick={() => clearAll.mutate(clearableIds)}
              >
                确认清空
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">
            {groupId || query
              ? "仅清空当前筛选结果中的会话；其他分组不受影响。"
              : "清空后可在「查看已归档」之外重新开始对话。已归档会话不会被删除。"}
          </p>
        </Dialog>
      ) : null}
    </aside>
  );
}
