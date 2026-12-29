import { memo } from "react";
import { useRef } from "react";
import { AlertTriangle } from "lucide-react";
import { SelectionMiniAssist } from "./SelectionMiniAssist";
import { chatMessageContent, type AgentName, type ChatMessage } from "@agentdesk/shared";
import { Markdown } from "../../components/Markdown";
import { AGENT_META } from "../../lib/agents";
import { ChatRequestTrace } from "./ChatRequestTrace";
import { ChatTimeline } from "./ChatTimeline";
import { ChatKnowledgeReferences } from "./ChatKnowledgeReferences";
import { SavedSteps } from "./Steps";
import type { LiveTurn } from "./useChatStream";
import type { useTaskObservation } from "./useTaskObservation";

function AgentAvatar({ agent }: { agent: AgentName | null }) {
  const meta = AGENT_META[agent ?? "orchestrator"];
  return (
    <div className="grid h-6 w-6 shrink-0 place-items-center rounded-lg border border-brand/20 bg-brand/10 text-brand">
      <meta.icon className="h-3.5 w-3.5" />
    </div>
  );
}

const SavedMessage = memo(function SavedMessage({ message }: { message: ChatMessage }) {
  if (message.role === "user")
    return (
      <div className="flex justify-end">
        <div className="chat-message-user max-w-[90%] whitespace-pre-wrap break-words px-4 py-2.5 text-[14px] leading-7 sm:max-w-[82%]">
          {message.content}
        </div>
      </div>
    );
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center gap-2 text-[13px] font-semibold">
        <AgentAvatar agent={message.agent} />
        {AGENT_META[message.agent ?? "orchestrator"].label}
      </div>
      <div className="min-w-0 flex-1 pl-0 sm:pl-8">
        {message.display?.length ? (
          <ChatTimeline blocks={message.display} />
        ) : (
          <>
            <SavedSteps calls={message.toolCalls} />
            <Markdown>{chatMessageContent(message.content)}</Markdown>
          </>
        )}
        {message.knowledgeReferences?.length ? (
          <ChatKnowledgeReferences references={message.knowledgeReferences} />
        ) : null}
        {message.contextTrace && <ChatRequestTrace trace={message.contextTrace} />}
      </div>
    </div>
  );
});

export function ChatTranscript({
  messages = [],
  live,
  livePersisted,
  observed,
  running,
  waiting,
}: {
  messages?: ChatMessage[];
  live: LiveTurn | null;
  livePersisted: boolean;
  observed: ReturnType<typeof useTaskObservation>;
  running: boolean;
  waiting?: "question" | "action";
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={rootRef} className="contents">
      <SelectionMiniAssist containerRef={rootRef} />
      {messages.map((message) => (
        <SavedMessage key={message.id} message={message} />
      ))}
      {live && !livePersisted ? (
        <>
          {!messages.some((m) => m.content === live.userMessage && m.role === "user") ? (
            <div className="chat-message-in flex justify-end">
              <div className="chat-message-user max-w-[90%] whitespace-pre-wrap break-words px-4 py-2.5 text-[14px] leading-7 sm:max-w-[82%]">
                {live.userMessage}
              </div>
            </div>
          ) : null}
          <div className="chat-message-in flex min-w-0 flex-col gap-2">
            <div className="flex items-center gap-2 text-[13px] font-semibold">
              <AgentAvatar agent={live.agent} />
              {AGENT_META[live.agent ?? "orchestrator"].label}
            </div>
            <div className="min-w-0 flex-1 pl-0 sm:pl-8">
              <ChatTimeline
                blocks={live.progress.blocks}
                phase={live.progress.phase}
                status={live.progress.status}
                progress={observed?.progress}
                waiting={waiting}
              />
              {live.error ? (
                <div className="mt-2 flex items-start gap-2 rounded-xl border border-danger/40 bg-danger/5 px-3 py-2 text-[13px] text-danger">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  {live.error}
                </div>
              ) : null}
            </div>
          </div>
        </>
      ) : null}
      {!live && running ? (
        <div className="space-y-2" aria-live="polite">
          <ChatTimeline
            blocks={observed?.timeline.blocks ?? []}
            phase={observed?.timeline.phase ?? "thinking"}
            status={observed?.timeline.status}
            progress={observed?.progress}
            waiting={waiting}
          />
        </div>
      ) : null}
    </div>
  );
}
