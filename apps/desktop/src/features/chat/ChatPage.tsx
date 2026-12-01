import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowDown, Menu, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentName, ModelSelection } from "@agentdesk/shared";
import { http } from "../../lib/http";
import { BrowserLivePanel } from "../../components/BrowserLivePanel";
import { api } from "../../lib/api";
import { chatRoute } from "../../router";
import { useUi } from "../../stores/ui";
import { Composer, type ComposerProject } from "./Composer";
import { conversationDraftScope, useChatDrafts } from "./drafts";
import { conversationsApi } from "./conversations-api";
import { toast } from "../../lib/toast";
import { ActionPrompt } from "./ActionPrompt";
import { ConversationList } from "./ConversationList";
import { HomeHero } from "./HomeHero";
import { SessionPanel, useSessionWorkbench } from "./SessionPanel";
import { QuestionPrompt } from "./Steps";
import { ChatTranscript } from "./ChatTranscript";
import { useChatStream } from "./useChatStream";
import { ArtifactCards } from "./ChatArtifacts";
import { ChatArtifactSidebar, useChatArtifactSidebar } from "./ChatArtifactSidebar";
import { ChatHeader } from "./ChatHeader";
import { useChatApprovals } from "./useChatApprovals";
import { useTaskObservation } from "./useTaskObservation";
import { AutomationInteractions } from "../automations/AutomationInteractions";
import { AutomationFollowup } from "../automations/AutomationFollowup";
import { AutomationRecovery } from "../automations/AutomationRecovery";
import { automationIsRunning, automationStatusLabel } from "../automations/status";
import {
  AnimatePresence,
  Button,
  MotionConfig,
  motion,
  surfaceTransition,
  useReducedMotion,
} from "@agentdesk/ui";
import { useChatScroll } from "./useChatScroll";
import "./chat.css";

export function ChatPage() {
  const { c: conversationId } = chatRoute.useSearch();
  const navigate = useNavigate();
  const [agent, setAgent] = useState<AgentName>("orchestrator");
  const [panelOpen, setPanelOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const workbench = useSessionWorkbench(conversationId, agent);
  const chatPrefill = useUi((s) => s.chatPrefill);
  const setChatPrefill = useUi((s) => s.setChatPrefill);
  const browserPanelOpen = useUi((s) => s.browserPanelOpen);
  const activeBrowserSessionId = useUi((s) => s.activeBrowserSessionId);
  const [draftProject, setDraftProject] = useState<ComposerProject | null>(null);
  const pendingNewConversation = useRef<{ routeEpoch: number } | null>(null);
  const activeRoute = useRef({ conversationId, epoch: 0 });
  if (activeRoute.current.conversationId !== conversationId) {
    activeRoute.current = { conversationId, epoch: activeRoute.current.epoch + 1 };
  }
  const reduced = useReducedMotion();

  const onConversation = useCallback(
    (id: string) => {
      const pending = pendingNewConversation.current;
      pendingNewConversation.current = null;
      // 离开再回到新会话也算新的草稿页面，迟到事件不能接管它。
      if (
        !pending ||
        pending.routeEpoch !== activeRoute.current.epoch ||
        activeRoute.current.conversationId
      )
        return;
      useChatDrafts.getState().move(conversationDraftScope(), conversationDraftScope(id));
      void navigate({ to: "/", search: { c: id }, replace: true });
    },
    [navigate],
  );
  const { live, send, stop, clearConnectionError, streaming } = useChatStream(
    onConversation,
    conversationId,
  );
  const scroll = useChatScroll(conversationId, Boolean(conversationId || live));
  const automation = workbench.data?.task?.automationId ? workbench.data.task : null;
  const queryClient = useQueryClient();
  const cancelAutomation = useMutation({
    mutationFn: (id: string) => api.cancelAutomationTask(id),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["session-workbench", conversationId] }),
  });
  const running =
    streaming ||
    (automation
      ? automationIsRunning(automation.automationStatus)
      : workbench.data?.activity === "running");
  const observed = useTaskObservation(
    conversationId,
    workbench.data?.task?.id,
    workbench.data?.task?.currentRunId,
    running || Boolean(automation),
    Boolean(automation),
  );
  const artifactSidebar = useChatArtifactSidebar({
    conversationId,
    versions: workbench.data?.artifacts,
    observed,
    running,
    automation,
  });
  const openArtifact = (id: string | null) => {
    artifactSidebar.select(id);
    setPanelOpen(false);
  };
  const messages = useQuery({
    queryKey: ["messages", conversationId],
    queryFn: () => api.messages(conversationId!),
    enabled: !!conversationId,
    refetchInterval: running ? 2500 : false,
  });
  const livePersisted =
    !!live &&
    messages.data?.some(
      (message) =>
        message.id === live.messageId ||
        (message.role === "assistant" && Date.parse(message.createdAt) >= live.startedAt),
    );
  useEffect(() => {
    if (live?.error && (observed || livePersisted)) clearConnectionError();
  }, [live?.error, observed, livePersisted, clearConnectionError]);
  const { action: pendingAction, question: pendingQuestion } = useChatApprovals(
    workbench.data,
    live?.steps,
  );
  const approvalKind = pendingQuestion ? "question" : pendingAction ? "action" : undefined;
  const headerStatus = approvalKind
    ? "pending"
    : compacting || workbench.data?.activity === "compacting"
      ? "compacting"
      : running
        ? "running"
        : "idle";

  useEffect(() => {
    if (!chatPrefill) return;
    if (chatPrefill.agent) setAgent(chatPrefill.agent as AgentName);
    useChatDrafts.getState().setText(conversationDraftScope(conversationId), chatPrefill.message);
    setChatPrefill(null);
  }, [chatPrefill, setChatPrefill, conversationId]);

  useEffect(() => setHistoryOpen(false), [conversationId]);
  useEffect(() => {
    if (conversationId) setDraftProject(null);
  }, [conversationId]);

  const linkedProjectId = conversationId
    ? (workbench.data?.conversation.projectId ?? null)
    : (draftProject?.id ?? null);

  const handleProjectChange = async (project: ComposerProject | null) => {
    if (!conversationId) {
      setDraftProject(project);
      return;
    }
    try {
      await conversationsApi.patch(conversationId, { projectId: project?.id ?? null });
      void queryClient.invalidateQueries({ queryKey: ["session-workbench", conversationId] });
      void queryClient.invalidateQueries({ queryKey: ["conversations"] });
    } catch (error) {
      toast(error instanceof Error ? error.message : "关联项目失败", { tone: "danger" });
    }
  };

  const handleSend = (text: string, forced?: AgentName, modelSelection?: ModelSelection) => {
    scroll.toBottom(false);
    useChatDrafts.getState().setText(conversationDraftScope(conversationId), "");
    pendingNewConversation.current = conversationId
      ? null
      : { routeEpoch: activeRoute.current.epoch };
    artifactSidebar.reset();
    void send(
      text,
      conversationId,
      (forced ?? agent) === "orchestrator" ? undefined : (forced ?? agent),
      conversationId ? undefined : (draftProject?.path ?? undefined),
      modelSelection,
    );
  };

  const composer = (
    <Composer
      onSend={(t, options) => handleSend(t, undefined, options?.modelSelection)}
      onStop={() => {
        if (streaming) void stop();
        else if (automation) cancelAutomation.mutate(automation.id);
        else if (workbench.data?.task?.currentRunId)
          void http.post(`/runs/${encodeURIComponent(workbench.data.task.currentRunId)}/cancel`);
      }}
      streaming={running}
      disabled={
        compacting ||
        Boolean(automation) ||
        workbench.data?.activity === "compacting" ||
        workbench.data?.task?.purpose === "reference_analysis"
      }
      agent={agent}
      draftScopeId={conversationDraftScope(conversationId)}
      onAgentChange={setAgent}
      autoFocus
      large={!conversationId && !live}
      context={workbench.data?.context}
      projectId={linkedProjectId}
      projectName={
        conversationId
          ? (workbench.data?.workspace?.split(/[/\\]/).filter(Boolean).at(-1) ?? null)
          : (draftProject?.name ?? null)
      }
      onProjectChange={handleProjectChange}
      onOpenContext={
        conversationId
          ? () => {
              artifactSidebar.select(null);
              setPanelOpen(true);
            }
          : undefined
      }
    />
  );

  const empty = !conversationId && !live;
  const showBrowser = browserPanelOpen && !!activeBrowserSessionId;
  return (
    <MotionConfig reducedMotion="user">
      <div className="chat-workspace relative flex h-full min-w-0 overflow-hidden">
        {historyOpen ? (
          <button
            type="button"
            aria-label="关闭会话列表"
            className="absolute inset-0 z-20 bg-fg/20 lg:hidden"
            onClick={() => setHistoryOpen(false)}
          />
        ) : null}
        <div
          className={`${historyOpen ? "absolute inset-y-0 left-0 z-30 flex shadow-xl" : "hidden"} lg:flex lg:shadow-none`}
        >
          <ConversationList activeId={conversationId} />
          {historyOpen ? (
            <button
              type="button"
              aria-label="收起会话列表"
              onClick={() => setHistoryOpen(false)}
              className="absolute right-3 top-3 rounded-lg bg-surface p-2 text-muted lg:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>
        <div className="chat-main flex min-w-0 flex-1 flex-col">
          {empty || !conversationId ? (
            <div className="flex min-h-12 items-center border-b px-4 lg:hidden">
              <button
                type="button"
                aria-label="打开会话列表"
                title="会话列表"
                onClick={() => setHistoryOpen(true)}
                className="rounded-md p-2 text-muted hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand"
              >
                <Menu className="h-4 w-4" />
              </button>
              <span className="ml-2 truncate text-sm font-medium">
                {workbench.data?.conversation.title ?? "对话"}
              </span>
            </div>
          ) : null}
          {empty ? (
            <HomeHero
              composer={composer}
              onPick={(prompt, a) => {
                if (a) setAgent(a as AgentName);
                handleSend(prompt, a as AgentName | undefined);
              }}
            />
          ) : (
            <>
              {conversationId && (
                <ChatHeader
                  title={workbench.data?.conversation.title ?? "对话"}
                  status={headerStatus}
                  artifactLabel={artifactSidebar.label}
                  panelOpen={panelOpen}
                  onOpenHistory={() => setHistoryOpen(true)}
                  onToggleArtifacts={() => {
                    artifactSidebar.toggle();
                    setPanelOpen(false);
                  }}
                  onToggleWorkbench={() => {
                    artifactSidebar.select(null);
                    setPanelOpen((open) => !open);
                  }}
                />
              )}
              <div
                ref={scroll.viewport}
                onScroll={scroll.onScroll}
                data-testid="chat-scroll"
                className="min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none]"
              >
                <div
                  ref={scroll.content}
                  className="mx-auto flex max-w-[840px] flex-col gap-8 px-5 py-7 sm:px-9 sm:py-10"
                >
                  <ChatTranscript
                    messages={messages.data}
                    live={live}
                    livePersisted={Boolean(livePersisted)}
                    observed={observed}
                    running={running}
                    waiting={approvalKind}
                  />
                  {automation ? (
                    <div className="space-y-3">
                      {!running ? (
                        <p role="status" className="text-sm text-muted">
                          {automationStatusLabel(automation.automationStatus ?? "queued")}
                        </p>
                      ) : null}
                      <AutomationInteractions taskId={automation.id} />
                    </div>
                  ) : null}
                  <ArtifactCards artifacts={artifactSidebar.artifacts} onOpen={openArtifact} />
                </div>
              </div>
              <div className="chat-dock relative mx-auto w-full max-w-[840px] px-4 pt-3 pb-3 sm:px-8 sm:pb-4">
                <AnimatePresence>
                  {scroll.away ? (
                    <motion.button
                      key="latest"
                      type="button"
                      onClick={() => scroll.toBottom()}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: 6 }}
                      transition={{ duration: reduced ? 0 : 0.16 }}
                      className="absolute -top-10 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full border bg-elevated px-3 py-2 text-xs shadow-lg"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                      回到最新消息
                    </motion.button>
                  ) : null}
                </AnimatePresence>
                {automation ? (
                  <div className="space-y-2 rounded-xl border bg-surface p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                      <Link to="/automations" className="rounded px-1 py-2 hover:text-brand">
                        查看自动化与运行记录
                      </Link>
                      {!["completed", "cancelled"].includes(automation.automationStatus ?? "") ? (
                        <div className="space-y-1">
                          <Button
                            size="sm"
                            disabled={cancelAutomation.isPending}
                            onClick={() => cancelAutomation.mutate(automation.id)}
                          >
                            {cancelAutomation.isPending ? "正在请求停止…" : "停止任务及后续触发"}
                          </Button>
                          <p>将停用此自动化，保留已有会话与成果。</p>
                        </div>
                      ) : null}
                    </div>
                    {cancelAutomation.error ? (
                      <p role="alert" className="text-xs text-danger">
                        {cancelAutomation.error.message}
                      </p>
                    ) : null}
                    {automation.automationStatus === "needs_attention" ? (
                      <AutomationRecovery
                        taskId={automation.id}
                        conversationId={automation.conversationId}
                      />
                    ) : null}
                    {automation.automationStatus === "completed" ? (
                      <AutomationFollowup
                        key={automation.currentRunId}
                        taskId={automation.id}
                        conversationId={automation.conversationId}
                      />
                    ) : null}
                  </div>
                ) : pendingQuestion ? (
                  <QuestionPrompt
                    key={pendingQuestion.approval.id}
                    approvalId={pendingQuestion.approval.id}
                    detail={pendingQuestion.approval.detail}
                    options={pendingQuestion.options}
                    index={pendingQuestion.index}
                    total={pendingQuestion.total}
                  />
                ) : pendingAction ? (
                  <ActionPrompt key={pendingAction.id} approval={pendingAction} />
                ) : (
                  composer
                )}
                {!automation && !pendingAction && !pendingQuestion ? (
                  <p className="mt-2 hidden text-center text-[10px] text-subtle sm:block">
                    Enter 发送 · Shift + Enter 换行
                  </p>
                ) : null}
              </div>
            </>
          )}
        </div>
        <ChatArtifactSidebar
          sidebar={artifactSidebar}
          hidden={showBrowser}
          onSelect={openArtifact}
        />
        <AnimatePresence initial={false}>
          {conversationId && panelOpen && !showBrowser && !artifactSidebar.isOpen ? (
            <motion.div
              key="session-panel"
              initial={{ opacity: 0, x: reduced ? 0 : 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: reduced ? 0 : 24 }}
              transition={reduced ? { duration: 0 } : surfaceTransition}
              className="absolute inset-y-0 right-0 z-30 flex max-w-full bg-surface shadow-xl xl:static xl:shadow-none"
            >
              <SessionPanel
                key={conversationId}
                conversationId={conversationId}
                agent={agent}
                streaming={streaming}
                compacting={compacting}
                onCompacting={setCompacting}
                onClose={() => setPanelOpen(false)}
              />
            </motion.div>
          ) : null}
        </AnimatePresence>
        <AnimatePresence initial={false}>
          {showBrowser ? (
            <motion.div
              key="browser"
              initial={{ opacity: 0, x: reduced ? 0 : 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: reduced ? 0 : 20 }}
              transition={reduced ? { duration: 0 } : surfaceTransition}
              className="absolute inset-y-0 right-0 z-30 max-w-full bg-surface shadow-xl xl:static xl:shadow-none"
            >
              <BrowserLivePanel
                sessionId={activeBrowserSessionId!}
                className="max-w-[calc(100vw-24px)]"
              />
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
