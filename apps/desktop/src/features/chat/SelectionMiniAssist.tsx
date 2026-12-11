import { useMutation } from "@tanstack/react-query";
import { Badge, Spinner } from "@agentdesk/ui";
import { Languages, ListTodo, Sparkles, X } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";
import { http } from "../../lib/http";
import { toast } from "../../lib/toast";
import { useSuperbench } from "../../stores/superbench";

interface SelectionPopup {
  text: string;
  top: number;
  left: number;
}

export function SelectionMiniAssist({
  containerRef,
  conversationId,
}: {
  containerRef: RefObject<HTMLDivElement | null>;
  conversationId?: string;
}) {
  const addTodo = useSuperbench((s) => s.addTodo);
  const [selection, setSelection] = useState<SelectionPopup | null>(null);
  const [answer, setAnswer] = useState<{ mode: "explain" | "translate"; text: string } | null>(
    null,
  );

  const assist = useMutation({
    mutationFn: (payload: { mode: "explain" | "translate"; text: string }) =>
      http.post<{ result: string; source: "llm" | "fallback" }>("/chat/mini-assist", payload),
    onSuccess: (data, variables) => {
      setAnswer({ mode: variables.mode, text: data.result });
    },
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    function handleMouseUp() {
      const sel = window.getSelection();
      const text = sel?.toString().trim() ?? "";
      if (text.length < 4 || !sel || sel.rangeCount === 0) {
        setSelection(null);
        return;
      }
      const range = sel.getRangeAt(0);
      if (!el?.contains(range.commonAncestorContainer)) {
        setSelection(null);
        return;
      }
      const rect = range.getBoundingClientRect();
      setSelection({
        text: text.slice(0, 1200),
        top: Math.max(64, rect.top - 46),
        left: Math.min(window.innerWidth - 260, Math.max(20, rect.left)),
      });
    }

    el.addEventListener("mouseup", handleMouseUp);
    return () => el.removeEventListener("mouseup", handleMouseUp);
  }, [containerRef]);

  function handleAddTodo() {
    if (!selection) return;
    addTodo(selection.text.slice(0, 120), conversationId);
    setSelection(null);
    toast("已加入会话待办清单", { tone: "success" });
  }

  return (
    <>
      {selection ? (
        <div
          style={{ top: selection.top, left: selection.left }}
          className="lb-glass fixed z-50 flex items-center gap-1 rounded-full border border-brand/35 px-1.5 py-1 shadow-xl"
        >
          <button
            type="button"
            onClick={() => assist.mutate({ mode: "explain", text: selection.text })}
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium text-fg transition-colors hover:bg-brand/12 hover:text-brand"
          >
            <Sparkles className="h-3.5 w-3.5 text-brand" />
            小助手解释
          </button>
          <button
            type="button"
            onClick={() => assist.mutate({ mode: "translate", text: selection.text })}
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium text-fg transition-colors hover:bg-brand/12 hover:text-brand"
          >
            <Languages className="h-3.5 w-3.5 text-brand" />
            翻译
          </button>
          <button
            type="button"
            onClick={handleAddTodo}
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium text-fg transition-colors hover:bg-brand/12 hover:text-brand"
          >
            <ListTodo className="h-3.5 w-3.5 text-success" />
            记为待办
          </button>
        </div>
      ) : null}

      {assist.isPending || answer ? (
        <div className="lb-glass fixed right-6 bottom-24 z-50 w-[340px] max-w-[calc(100vw-32px)] rounded-2xl border border-brand/30 p-3.5 shadow-2xl">
          <div className="mb-2 flex items-center justify-between gap-2">
            <Badge tone="brand">
              <Sparkles className="h-3 w-3" />
              {answer?.mode === "translate"
                ? "轻量翻译 · 不占主上下文"
                : "小助手解释 · 不占主上下文"}
            </Badge>
            <button
              type="button"
              aria-label="关闭小助手"
              onClick={() => setAnswer(null)}
              className="rounded-lg p-1 text-muted hover:bg-surface-2 hover:text-fg"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {assist.isPending ? (
            <div className="flex items-center gap-2 py-3 text-[12px] text-muted">
              <Spinner className="h-3.5 w-3.5" />
              正在用轻量模型处理选中内容…
            </div>
          ) : (
            <p className="whitespace-pre-wrap text-[12.5px] leading-5.5 text-fg">{answer?.text}</p>
          )}
        </div>
      ) : null}
    </>
  );
}
