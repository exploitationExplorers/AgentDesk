import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface PinnedCommand {
  id: string;
  label: string;
  prompt: string;
}

export interface SessionTodo {
  id: string;
  text: string;
  done: boolean;
  conversationId?: string;
  createdAt: string;
}

export interface ScheduledPrompt {
  id: string;
  text: string;
  triggerLabel: string;
  createdAt: string;
}

const DEFAULT_COMMANDS: PinnedCommand[] = [
  {
    id: "cmd-diff",
    label: "⚡ 审查 Diff",
    prompt: "请审查当前仓库的 Git Diff，指出潜在 Bug、边界风险与改进建议。",
  },
  {
    id: "cmd-test",
    label: "🧪 补全单测",
    prompt: "请为本次改动的核心逻辑补全边界单元测试，并运行测试验证通过。",
  },
  {
    id: "cmd-summary",
    label: "📝 写入知识库",
    prompt: "请用结构化要点总结本次架构决策与踩坑记录，整理成可归档的 Markdown 笔记。",
  },
];

interface SuperbenchState {
  pinnedCommands: PinnedCommand[];
  todos: SessionTodo[];
  scheduled: ScheduledPrompt[];
  splitConversationId: string | null;
  addCommand: (label: string, prompt: string) => void;
  removeCommand: (id: string) => void;
  addTodo: (text: string, conversationId?: string) => void;
  toggleTodo: (id: string) => void;
  removeTodo: (id: string) => void;
  addScheduled: (text: string, triggerLabel?: string) => void;
  removeScheduled: (id: string) => void;
  setSplitConversationId: (id: string | null) => void;
}

export const useSuperbench = create<SuperbenchState>()(
  persist(
    (set) => ({
      pinnedCommands: DEFAULT_COMMANDS,
      todos: [
        {
          id: "todo-welcome",
          text: "在「设置 → Agent 底座」确认本机已探测到的 CLI 工具",
          done: false,
          createdAt: new Date().toISOString(),
        },
      ],
      scheduled: [],
      splitConversationId: null,
      addCommand: (label, prompt) =>
        set((state) => ({
          // Keep at most 3 pinned commands above the composer for a clean single-row strip.
          pinnedCommands: [
            ...state.pinnedCommands.slice(-2),
            { id: `cmd-${Date.now()}`, label: label.trim(), prompt: prompt.trim() },
          ],
        })),
      removeCommand: (id) =>
        set((state) => ({
          pinnedCommands: state.pinnedCommands.filter((c) => c.id !== id),
        })),
      addTodo: (text, conversationId) =>
        set((state) => ({
          todos: [
            {
              id: `todo-${Date.now()}`,
              text: text.trim(),
              done: false,
              conversationId,
              createdAt: new Date().toISOString(),
            },
            ...state.todos,
          ],
        })),
      toggleTodo: (id) =>
        set((state) => ({
          todos: state.todos.map((t) => (t.id === id ? { ...t, done: !t.done } : t)),
        })),
      removeTodo: (id) =>
        set((state) => ({
          todos: state.todos.filter((t) => t.id !== id),
        })),
      addScheduled: (text, triggerLabel = "额度恢复后自动执行") =>
        set((state) => ({
          scheduled: [
            {
              id: `sched-${Date.now()}`,
              text: text.trim(),
              triggerLabel,
              createdAt: new Date().toISOString(),
            },
            ...state.scheduled,
          ],
        })),
      removeScheduled: (id) =>
        set((state) => ({
          scheduled: state.scheduled.filter((s) => s.id !== id),
        })),
      setSplitConversationId: (id) => set({ splitConversationId: id }),
    }),
    {
      name: "agentdesk-superbench",
      partialize: (s) => ({
        pinnedCommands: s.pinnedCommands,
        todos: s.todos,
        scheduled: s.scheduled,
      }),
    },
  ),
);
