import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowUp,
  ChevronDown,
  Loader2,
  Plus,
  Settings2,
  Square,
  Sparkles,
  WandSparkles,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type {
  AgentName,
  ConversationContextStatus,
  ModelSelection,
  ReasoningEffort,
} from "@agentdesk/shared";
import {
  Button,
  ChoiceMenu,
  DeepAgentComposer,
  ReasoningEffortSlider,
  THINKING_DEPTH_TO_EFFORT,
  effortToThinkingDepth,
  type ThinkingDepth,
  cn,
} from "@agentdesk/ui";
import { ModelBrandIcon } from "../../components/ModelBrandIcon";
import { AGENT_META } from "../../lib/agents";
import { api, type SkillInfo } from "../../lib/api";
import { AnchoredPortal } from "./AnchoredPortal";
import { applyMentionAt, filterMentionSkills, mentionQueryAt } from "./mentions";
import { SkillMentionMenu } from "./SkillMentionMenu";
import { EMPTY_CHAT_DRAFT, useChatDrafts } from "./drafts";
import { usePromptOptimization } from "./usePromptOptimization";
import { PromptOptimizationPreview } from "./PromptOptimizationPreview";
import { ProjectFolderPicker, type ComposerProject } from "./ProjectFolderPicker";

const EFFORT_STORAGE_KEY = "agentdesk.composer.reasoningEffort";

function readStoredEffort(): ReasoningEffort {
  try {
    const raw = localStorage.getItem(EFFORT_STORAGE_KEY);
    if (raw === "minimal" || raw === "low" || raw === "medium" || raw === "high" || raw === "xhigh")
      return raw;
  } catch {
    /* ignore */
  }
  return "medium";
}

const AGENT_ORDER: AgentName[] = ["orchestrator", "project", "deploy", "research", "code"];

export type { ComposerProject };

export function Composer({
  onSend,
  onStop,
  streaming,
  agent,
  onAgentChange,
  initial,
  autoFocus,
  large,
  disabled = false,
  context,
  onOpenContext,
  projectId,
  projectName,
  onProjectChange,
  draftScopeId,
}: {
  onSend: (text: string, options?: { modelSelection?: ModelSelection }) => void;
  onStop: () => void;
  streaming: boolean;
  agent: AgentName;
  onAgentChange?: (agent: AgentName) => void;
  initial?: string;
  autoFocus?: boolean;
  large?: boolean;
  disabled?: boolean;
  context?: ConversationContextStatus | null;
  onOpenContext?: () => void;
  projectId?: string | null;
  projectName?: string | null;
  onProjectChange?: (project: ComposerProject | null) => void;
  draftScopeId?: string;
}) {
  const localScopeId = useId();
  const scopeId = draftScopeId ?? `composer:${localScopeId}`;
  const draft = useChatDrafts((state) => state.drafts[scopeId] ?? EMPTY_CHAT_DRAFT);
  const text = draft.text;
  const setText = (value: string) => useChatDrafts.getState().setText(scopeId, value);
  const [caret, setCaret] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const [effort, setEffort] = useState<ReasoningEffort>(() => readStoredEffort());
  const [effortOpen, setEffortOpen] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);
  const effortRoot = useRef<HTMLDivElement>(null);
  const effortPortal = useRef<HTMLDivElement>(null);
  const effortTrigger = useRef<HTMLButtonElement>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const bindings = useQuery({ queryKey: ["bindings"], queryFn: api.bindings });
  const providers = useQuery({ queryKey: ["providers"], queryFn: api.providers });
  const skills = useQuery({ queryKey: ["skills"], queryFn: api.skills });
  const own = bindings.data?.find((item) => item.agent === agent);
  const binding = own?.model ? own : bindings.data?.find((item) => item.agent === "orchestrator");
  const model = context?.model ?? binding?.model;
  const providerId = context?.providerId ?? binding?.providerId;
  const provider = providers.data?.find((item) => item.id === providerId);
  const selection: ModelSelection | undefined =
    model && provider?.enabled && provider.hasKey
      ? { providerId: provider.id, model, reasoningEffort: effort }
      : undefined;
  const optimization = usePromptOptimization({
    scopeId,
    projectId,
    agent,
    modelSelection: selection,
    unavailable: streaming || disabled,
  });
  const thinkingDepth = effortToThinkingDepth(effort);
  const effortLabel =
    thinkingDepth === "simple" ? "轻量" : thinkingDepth === "deep" ? "深入" : "标准";
  const percent = context
    ? Math.min(
        100,
        Math.round((context.estimatedInputTokens / Math.max(1, context.inputBudgetTokens)) * 100),
      )
    : null;
  const activeMention = mentionDismissed ? null : mentionQueryAt(text, caret);
  const mentionItems = useMemo(
    () => (activeMention ? filterMentionSkills(skills.data ?? [], activeMention.query, agent) : []),
    [activeMention, skills.data, agent],
  );
  const mentionOpen = Boolean(activeMention) && mentionItems.length > 0 && !streaming && !disabled;

  useEffect(() => {
    if (initial) useChatDrafts.getState().setText(scopeId, initial);
  }, [initial, scopeId]);

  useEffect(() => {
    setCaret(0);
    setMentionDismissed(true);
  }, [scopeId]);

  useEffect(() => {
    setMentionIndex(0);
  }, [activeMention?.query, mentionItems.length]);

  useEffect(() => {
    try {
      localStorage.setItem(EFFORT_STORAGE_KEY, effort);
    } catch {
      /* ignore */
    }
  }, [effort]);

  useEffect(() => {
    if (!effortOpen) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (effortRoot.current?.contains(target) || effortPortal.current?.contains(target)) return;
      setEffortOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setEffortOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", onKey);
    };
  }, [effortOpen]);

  useEffect(() => {
    if (disabled || streaming) setEffortOpen(false);
  }, [disabled, streaming]);

  const syncCaret = () => {
    const element = ref.current;
    if (!element) return;
    setCaret(element.selectionStart);
  };

  const insertSkill = (skill: SkillInfo) => {
    if (!activeMention) return;
    const next = applyMentionAt(text, activeMention.start, activeMention.end, skill.name);
    setText(next.value);
    setCaret(next.caret);
    setMentionDismissed(false);
    requestAnimationFrame(() => {
      const element = ref.current;
      if (!element) return;
      element.focus();
      element.setSelectionRange(next.caret, next.caret);
      setCaret(element.selectionStart);
    });
  };

  const buildSelection = (): ModelSelection | undefined => {
    if (!providerId || !model) return undefined;
    return { providerId, model, reasoningEffort: effort };
  };

  const setThinkingDepth = (depth: ThinkingDepth) => {
    setEffort(THINKING_DEPTH_TO_EFFORT[depth]);
  };

  const submit = () => {
    if (mentionOpen) {
      const skill = mentionItems[mentionIndex] ?? mentionItems[0];
      if (skill) insertSkill(skill);
      return;
    }
    const value = text.trim();
    if (!value || streaming || disabled) return;
    const modelSelection = buildSelection();
    optimization.cancel();
    onSend(value, modelSelection ? { modelSelection } : undefined);
    setText("");
    setCaret(0);
    setMentionDismissed(false);
    setEffortOpen(false);
    ref.current?.focus();
  };

  const insertMentionTrigger = () => {
    if (streaming || disabled) return;
    const prefix = text && !/\s$/.test(text) ? `${text} @` : `${text}@`;
    setText(prefix);
    setMentionDismissed(false);
    requestAnimationFrame(() => {
      const element = ref.current;
      if (!element) return;
      element.focus();
      element.setSelectionRange(prefix.length, prefix.length);
      setCaret(prefix.length);
    });
  };

  return (
    <div ref={shellRef} className="relative">
      <AnchoredPortal open={mentionOpen} anchorRef={shellRef} width={352} gap={14}>
        <SkillMentionMenu
          items={mentionItems}
          index={Math.min(mentionIndex, mentionItems.length - 1)}
          query={activeMention?.query ?? ""}
          onHover={setMentionIndex}
          onSelect={insertSkill}
          onClose={() => setMentionDismissed(true)}
        />
      </AnchoredPortal>
      <DeepAgentComposer
        value={text}
        onValueChange={(value) => {
          setText(value);
          setMentionDismissed(false);
          requestAnimationFrame(syncCaret);
        }}
        onSubmit={submit}
        onSelect={syncCaret}
        onClick={syncCaret}
        onKeyUp={syncCaret}
        onKeyDown={(event) => {
          if (!mentionOpen) return;
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setMentionIndex((index) => (index + 1) % mentionItems.length);
            return;
          }
          if (event.key === "ArrowUp") {
            event.preventDefault();
            setMentionIndex((index) => (index - 1 + mentionItems.length) % mentionItems.length);
            return;
          }
          if (event.key === "Tab") {
            event.preventDefault();
            const skill = mentionItems[mentionIndex] ?? mentionItems[0];
            if (skill) insertSkill(skill);
            return;
          }
          if (event.key === "Escape") {
            event.preventDefault();
            setMentionDismissed(true);
          }
        }}
        inputRef={ref}
        autoFocus={autoFocus}
        large={large}
        disabled={disabled}
        aria-label="发送消息"
        aria-autocomplete="list"
        aria-expanded={mentionOpen}
        placeholder={streaming ? "任务进行中，可先写下接下来的想法…" : "尽管提问，输入 @ 选择技能"}
        toolbar={
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <button
              type="button"
              aria-label="插入技能"
              title="输入 @ 选择技能"
              disabled={streaming || disabled}
              onClick={insertMentionTrigger}
              className="grid h-7.5 w-7.5 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-40"
            >
              <Plus className="h-4 w-4" />
            </button>
            <div ref={effortRoot} className="relative flex min-w-0 items-center">
              <Link
                to="/settings"
                search={{ tab: "bindings" }}
                aria-label="配置 Agent 模型"
                title={model ? `当前模型：${model}，点击配置` : "配置 Agent 模型"}
                className="flex h-7.5 min-w-0 items-center gap-1.5 rounded-full pl-2 pr-1 text-[12.5px] font-medium text-fg transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand"
              >
                {model ? (
                  <ModelBrandIcon
                    model={model}
                    baseUrl={provider?.baseUrl}
                    api={provider?.api}
                    size={15}
                  />
                ) : (
                  <Settings2 className="h-3.5 w-3.5 shrink-0 text-muted" />
                )}
                <span className="max-w-[170px] truncate">{model ?? "配置模型"}</span>
              </Link>
              <button
                ref={effortTrigger}
                type="button"
                aria-label={`思考强度：${effortLabel}`}
                aria-haspopup="dialog"
                aria-expanded={effortOpen}
                title={`思考强度：${effortLabel}`}
                disabled={streaming || disabled || !providerId || !model}
                onClick={() => setEffortOpen((open) => !open)}
                className={cn(
                  "flex h-7.5 items-center gap-0.5 rounded-full px-1.5 text-[12px] transition-colors focus-visible:outline-2 focus-visible:outline-brand",
                  effortOpen || thinkingDepth !== "medium"
                    ? "text-brand hover:bg-brand/10"
                    : "text-muted hover:bg-surface-2 hover:text-fg",
                  (streaming || disabled || !providerId || !model) && "opacity-50",
                )}
              >
                <span>{effortLabel}</span>
                <ChevronDown className="h-3 w-3 shrink-0 opacity-75" />
              </button>
              <AnchoredPortal open={effortOpen} anchorRef={effortTrigger} width={220} gap={10}>
                <div
                  ref={effortPortal}
                  className="lb-popover rounded-2xl border border-border/70 bg-surface/95 p-3 shadow-[0_18px_48px_-20px_rgba(15,23,42,0.55)] backdrop-blur-md"
                >
                  <ReasoningEffortSlider
                    value={thinkingDepth}
                    onValueChange={setThinkingDepth}
                    disabled={streaming || disabled}
                  />
                </div>
              </AnchoredPortal>
            </div>
          </div>
        }
        action={
          <>
            <ChoiceMenu
              label="选择 Agent"
              align="right"
              value={agent}
              options={(onAgentChange ? AGENT_ORDER : [agent]).map((name) => {
                const meta = AGENT_META[name];
                return {
                  value: name,
                  label: name === "orchestrator" ? "自动调度" : `${meta.label} Agent`,
                  description: meta.description,
                  icon:
                    name === "orchestrator" ? (
                      <Sparkles className="h-3.5 w-3.5" />
                    ) : (
                      <meta.icon className="h-3.5 w-3.5" />
                    ),
                };
              })}
              onChange={(value) => {
                optimization.cancel();
                onAgentChange?.(value);
              }}
              disabled={!onAgentChange || streaming || disabled}
              className="h-7.5 shrink-0 rounded-full px-2.5 text-[12px] text-muted hover:bg-surface-2 hover:text-fg"
            />
            <ProjectFolderPicker
              projectId={projectId}
              projectName={projectName}
              onProjectChange={
                onProjectChange
                  ? (project) => {
                      optimization.cancel();
                      onProjectChange(project);
                    }
                  : undefined
              }
              disabled={streaming || disabled || !onProjectChange}
            />
            <button
              type="button"
              aria-label="优化提示词"
              title={
                optimization.state?.status === "pending"
                  ? "正在优化，可继续编辑草稿"
                  : "优化当前草稿，预览后应用；会产生一次模型请求"
              }
              disabled={
                !text.trim() || streaming || disabled || optimization.state?.status === "pending"
              }
              onClick={() => {
                if (optimization.state?.status === "ready") optimization.setPreviewOpen(true);
                else void optimization.start();
              }}
              className="grid h-7.5 w-7.5 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-brand focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-40"
            >
              {optimization.state?.status === "pending" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <WandSparkles className="h-3.5 w-3.5" />
              )}
            </button>
            {percent !== null && onOpenContext ? (
              <button
                type="button"
                onClick={onOpenContext}
                aria-label={`查看上下文预算，已用 ${percent}%`}
                title={`上下文预算估算：${percent}%`}
                className="flex h-7.5 items-center gap-1 rounded-full px-2 text-[11px] tabular-nums text-muted hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand"
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 20 20"
                  className={percent >= 85 ? "text-warning" : "text-brand"}
                  aria-hidden="true"
                >
                  <circle
                    cx="10"
                    cy="10"
                    r="7"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    opacity="0.15"
                  />
                  <circle
                    cx="10"
                    cy="10"
                    r="7"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    pathLength="100"
                    strokeDasharray={`${percent} 100`}
                    strokeLinecap="round"
                    transform="rotate(-90 10 10)"
                  />
                </svg>
                <span className="hidden sm:inline">{percent}%</span>
              </button>
            ) : null}
            <Button
              type="button"
              variant={streaming ? "secondary" : "primary"}
              size="icon"
              onClick={streaming ? onStop : submit}
              disabled={!streaming && (!text.trim() || disabled)}
              aria-label={streaming ? "停止" : "发送"}
              className="lb-composer-send h-9 w-9"
            >
              {streaming ? (
                <Square className="h-3 w-3 fill-current" />
              ) : (
                <ArrowUp className="h-4 w-4" strokeWidth={2.2} />
              )}
            </Button>
          </>
        }
      />
      {optimization.state ? (
        <div
          className="mt-2 flex flex-wrap items-center justify-between gap-2 px-2 text-xs"
          aria-live="polite"
        >
          {optimization.state.status === "pending" ? (
            <>
              <span role="status" className="flex items-center gap-2 text-muted">
                <Loader2 className="h-3 w-3 animate-spin" />
                正在优化，可继续编辑草稿…
              </span>
              <button
                type="button"
                onClick={optimization.cancel}
                className="rounded px-2 py-1 text-muted hover:text-fg"
              >
                取消优化
              </button>
            </>
          ) : optimization.state.status === "error" ? (
            <>
              <p role="alert" className="min-w-0 flex-1 break-words text-danger">
                {optimization.state.message}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void optimization.start()}
                  className="rounded px-2 py-1 text-brand"
                >
                  重试优化
                </button>
                <button
                  type="button"
                  onClick={optimization.cancel}
                  aria-label="关闭优化提示"
                  className="rounded p-1 text-muted"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          ) : (
            <>
              <span role="status" className="text-muted">
                {optimization.canApply
                  ? "提示词已优化，检查后应用。"
                  : "草稿已修改，优化结果仅供参考。"}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => optimization.setPreviewOpen(true)}
                  className="rounded px-2 py-1 text-brand"
                >
                  查看优化结果
                </button>
                <button
                  type="button"
                  onClick={optimization.cancel}
                  aria-label="放弃优化结果"
                  className="rounded p-1 text-muted"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          )}
        </div>
      ) : null}
      {optimization.state?.status === "ready" ? (
        <PromptOptimizationPreview
          key={optimization.state.snapshot.requestId}
          state={optimization.state}
          open={optimization.previewOpen}
          canApply={optimization.canApply}
          onClose={() => {
            optimization.setPreviewOpen(false);
            ref.current?.focus();
          }}
          onApply={() => {
            if (optimization.apply()) requestAnimationFrame(() => ref.current?.focus());
          }}
          onRetry={() => void optimization.start()}
        />
      ) : null}
    </div>
  );
}
