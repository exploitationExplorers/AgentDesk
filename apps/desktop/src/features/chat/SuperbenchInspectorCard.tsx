import { Badge, Button, Input, LiquidCard, cn } from "@agentdesk/ui";
import { Check, Clock, ListTodo, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useSuperbench } from "../../stores/superbench";

export function SuperbenchOverviewCard() {
  const todos = useSuperbench((s) => s.todos);
  const scheduled = useSuperbench((s) => s.scheduled);
  const addTodo = useSuperbench((s) => s.addTodo);
  const toggleTodo = useSuperbench((s) => s.toggleTodo);
  const removeTodo = useSuperbench((s) => s.removeTodo);
  const removeScheduled = useSuperbench((s) => s.removeScheduled);
  const [draft, setDraft] = useState("");

  const doneCount = todos.filter((t) => t.done).length;

  function handleAdd() {
    if (!draft.trim()) return;
    addTodo(draft);
    setDraft("");
  }

  return (
    <LiquidCard className="p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-fg">
          <ListTodo className="h-4 w-4 text-brand" />
          会话待办与预约队列
        </span>
        <div className="flex items-center gap-1.5">
          <Badge tone="success">
            待办 {doneCount} / {todos.length}
          </Badge>
          {scheduled.length > 0 ? <Badge tone="brand">预约 {scheduled.length}</Badge> : null}
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleAdd();
        }}
        className="mt-3 flex items-center gap-2"
      >
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="记录要跟进的事项（或在对话中划词一键记为待办）…"
          className="h-8 flex-1 text-[12px]"
        />
        <Button type="submit" size="sm" variant="secondary">
          <Plus className="h-3.5 w-3.5" />
          添加
        </Button>
      </form>

      <div className="mt-3 grid gap-1.5">
        {todos.slice(0, 6).map((item) => (
          <div
            key={item.id}
            className="group flex items-center gap-2 rounded-xl px-2 py-1.5 text-[12.5px] transition-colors hover:bg-surface-2/70"
          >
            <button
              type="button"
              onClick={() => toggleTodo(item.id)}
              className={cn(
                "grid h-4 w-4 shrink-0 place-items-center rounded border transition-colors",
                item.done
                  ? "border-success bg-success text-white"
                  : "border-border bg-surface hover:border-brand",
              )}
            >
              {item.done ? <Check className="h-3 w-3" /> : null}
            </button>
            <span
              className={cn("min-w-0 flex-1 truncate", item.done && "text-subtle line-through")}
            >
              {item.text}
            </span>
            <button
              type="button"
              aria-label="删除待办"
              onClick={() => removeTodo(item.id)}
              className="rounded p-1 text-subtle opacity-0 transition-opacity hover:text-danger group-hover:opacity-100"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        ))}
      </div>

      {scheduled.length > 0 ? (
        <div className="mt-3 border-t border-border/60 pt-2.5">
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-muted">
            <Clock className="h-3 w-3 text-brand" />
            已预约执行
          </div>
          <div className="grid gap-1.5">
            {scheduled.slice(0, 3).map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-surface-2/50 px-2.5 py-1.5 text-[11.5px]"
              >
                <span className="truncate text-fg">{item.text}</span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Badge tone="brand" className="px-1.5 py-0 text-[10px]">
                    {item.triggerLabel}
                  </Badge>
                  <button
                    type="button"
                    aria-label="取消预约"
                    onClick={() => removeScheduled(item.id)}
                    className="text-subtle hover:text-danger"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </LiquidCard>
  );
}
