import { useCallback, useEffect, useRef, type Dispatch } from "react";
import type { AgentName, AgentStreamEvent, ModelSelection } from "@agentdesk/shared";
import type { apiRequest as defaultApiRequest, ApiState } from "../client.js";
import { cliTranslation } from "../i18n/i18n.js";
import type { ChatAction, ChatSession } from "./chat-reducer.js";
import { useApprovalWaiter } from "./useApprovalWaiter.js";

export type ChatEventReader = (
  body: ReadableStream<Uint8Array>,
  onEvent: (event: AgentStreamEvent) => void | Promise<void>,
) => Promise<void>;

interface ChatTurnOptions {
  state: ApiState;
  apiRequest: typeof defaultApiRequest;
  consumeSse: ChatEventReader;
  agent: AgentName;
  modelSelection?: ModelSelection;
  workspace?: string;
  session: ChatSession;
  dispatch: Dispatch<ChatAction>;
}

export function useChatTurn({
  state,
  apiRequest,
  consumeSse,
  agent,
  modelSelection,
  workspace,
  session: { conversationId, status },
  dispatch,
}: ChatTurnOptions) {
  const busy = status !== "idle";
  const controllerRef = useRef<AbortController | null>(null);
  const { pendingCount, waitForApproval, answerLocally } = useApprovalWaiter(state, apiRequest);
  const cancelRequest = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
  }, []);
  useEffect(() => cancelRequest, [cancelRequest]);

  const submit = useCallback(
    async (message: string) => {
      const trimmed = message.trim();
      if (!trimmed || busy) return;
      dispatch({ type: "SUBMIT", message: trimmed });
      const controller = new AbortController();
      controllerRef.current = controller;
      try {
        const response = await apiRequest(state, "/chat", {
          method: "POST",
          body: JSON.stringify({
            message: trimmed,
            agent,
            modelSelection,
            workspace,
            conversationId: conversationId ?? undefined,
          }),
          signal: controller.signal,
        });
        if (!response.body)
          throw new Error(cliTranslation("terminal-ui").catalog.chatStreamMissing);
        await consumeSse(response.body, async (event) => {
          if (controller.signal.aborted || controllerRef.current !== controller) return;
          dispatch(event);
          if (event.type === "approval_required") {
            const decision = await waitForApproval(event.approvalId, controller.signal);
            if (!decision || controller.signal.aborted) return;
            if (decision.source === "local") {
              await apiRequest(state, `/approvals/${encodeURIComponent(event.approvalId)}`, {
                method: "POST",
                body: JSON.stringify({ approved: decision.approved, remember: decision.remember }),
                signal: controller.signal,
              });
            }
            dispatch({
              type: "APPROVAL_ANSWERED",
              approvalId: event.approvalId,
              approved: decision.approved,
            });
          }
        });
      } catch (error) {
        if (!controller.signal.aborted)
          dispatch({
            type: "error",
            message: error instanceof Error ? error.message : String(error),
          });
      } finally {
        if (controllerRef.current === controller) {
          controllerRef.current = null;
          dispatch({ type: "TURN_SETTLED" });
        }
      }
    },
    [
      state,
      agent,
      modelSelection,
      workspace,
      conversationId,
      busy,
      apiRequest,
      consumeSse,
      waitForApproval,
      dispatch,
    ],
  );

  function abortTurn() {
    controllerRef.current?.abort();
    dispatch({ type: "ABORT_TURN", message: cliTranslation("terminal-ui").catalog.turnAborted });
  }

  return { busy, submit, cancelRequest, abortTurn, pendingCount, answerLocally };
}
