import { useQuery } from "@tanstack/react-query";
import { Badge, Spinner } from "@agentdesk/ui";
import { Columns2, X } from "lucide-react";
import { Markdown } from "../../components/Markdown";
import { api } from "../../lib/api";

export function SplitConversationPane({
  conversationId,
  onClose,
}: {
  conversationId: string;
  onClose: () => void;
}) {
  const messages = useQuery({
    queryKey: ["messages", conversationId],
    queryFn: () => api.messages(conversationId),
  });
  const conversations = useQuery({
    queryKey: ["conversations"],
    queryFn: () => api.conversations(),
  });
  const title = conversations.data?.find((c) => c.id === conversationId)?.title ?? "分屏参照会话";

  return (
    <aside className="hidden min-h-0 w-[35%] max-w-[440px] min-w-[290px] flex-col border-l border-border/80 bg-surface/40 backdrop-blur-xl xl:flex">
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border/75 px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Columns2 className="h-4 w-4 shrink-0 text-brand" />
          <span className="truncate text-[13px] font-semibold text-fg">{title}</span>
          <Badge tone="brand" className="shrink-0 px-1.5 py-0 text-[10px]">
            ⌘ 分屏参照
          </Badge>
        </div>
        <button
          type="button"
          aria-label="关闭分屏"
          onClick={onClose}
          className="rounded-lg p-1 text-muted transition-colors hover:bg-surface-2 hover:text-fg"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {messages.isLoading ? (
          <div className="grid place-items-center py-10">
            <Spinner />
          </div>
        ) : !messages.data?.length ? (
          <div className="py-10 text-center text-[12px] text-muted">该参照会话暂无消息记录</div>
        ) : (
          messages.data.map((msg) => (
            <div
              key={msg.id}
              className={
                msg.role === "user"
                  ? "ml-8 rounded-2xl bg-brand/12 px-3.5 py-2.5 text-[12.5px] leading-5.5 text-fg"
                  : "rounded-2xl border border-border/75 bg-surface/85 px-3.5 py-2.5 text-[12.5px] leading-5.5 text-fg"
              }
            >
              <div className="mb-1 text-[10.5px] font-semibold text-subtle">
                {msg.role === "user" ? "你" : "Agent"}
              </div>
              <Markdown>{msg.content}</Markdown>
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
