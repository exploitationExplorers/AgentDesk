import type { TaskService } from "./tasks";
import { RunToolHistory } from "./run-tool-history";
import {
  estimateMessageTokens,
  estimateTokens,
  type Message,
  type PromptComposition,
} from "@agentdesk/agent-core";
import {
  ChatContextTrace,
  emptyChatProgress,
  reduceChatProgress,
  type AgentStreamEvent,
} from "@agentdesk/shared";
import type { Db } from "../db/client";
import { traces } from "../db/schema";
import { nowIso, toJsonSafe } from "../util";

export class ChatTurnTrace {
  private readonly start = Date.now();
  private progress = emptyChatProgress();
  private composition?: Omit<ChatContextTrace, "calls" | "omitted" | "outcome">;
  private readonly calls: ChatContextTrace["calls"] = [];
  private omitted = 0;

  constructor(
    private readonly db: Db,
    private readonly conversationId: string,
    private readonly emit: (event: AgentStreamEvent) => void,
  ) {}

  readonly tools = new RunToolHistory();
  forward(tasks: TaskService, shadow: { taskId: string; runId: string } | null) {
    return async (event: AgentStreamEvent) => {
      this.record(event);
      this.observe(event);
      this.tools.append(event);
      if (shadow) {
        try {
          await tasks.appendEvent({
            taskId: shadow.taskId,
            runId: shadow.runId,
            parentRunId: null,
            event,
          });
        } catch (error) {
          console.error("[tasks] shadow 事件转发失败", error);
        }
      }
    };
  }

  get blocks() {
    return this.progress.blocks;
  }

  record = (event: AgentStreamEvent) => {
    this.progress = reduceChatProgress(this.progress, event);
    if (event.type !== "text_delta") {
      this.db
        .insert(traces)
        .values({
          scope: `chat:${this.conversationId}`,
          event: toJsonSafe(event),
          createdAt: nowIso(),
        })
        .run();
    }
    this.emit(event);
  };

  compose(
    parts: PromptComposition,
    messages: Message[],
    summary: number,
    request: string,
    project?: string,
    knowledge?: string,
    guidance?: string,
  ) {
    const { agent, toolCount, memoryAllowed, ...system } = parts;
    this.composition = {
      agent,
      toolCount,
      memoryAllowed,
      historyCount: Math.max(0, messages.length - Number(summary > 0)),
      estimated: {
        ...system,
        request: estimateTokens(request),
        history: Math.max(0, estimateMessageTokens(messages) - summary),
        summary,
        project: estimateTokens(project ?? ""),
        knowledge: estimateTokens(knowledge ?? ""),
        guidance: estimateTokens(guidance ?? ""),
      },
    };
  }

  // Child agents can share the event channel when the task mirror is unavailable.
  observe(event: AgentStreamEvent) {
    if (
      event.type !== "model_usage" ||
      event.purpose !== "response" ||
      event.agent !== this.composition?.agent
    )
      return;
    if (this.calls.length >= 32) {
      this.omitted++;
      return;
    }
    this.calls.push({
      elapsedMs: Math.max(0, Date.now() - this.start),
      estimatedInput: event.estimatedInputTokens,
      input: event.inputTokens,
      output: event.outputTokens,
      cacheRead: event.cacheReadTokens,
      cacheWrite: event.cacheWriteTokens,
      window: event.contextWindow,
    });
  }

  snapshot(outcome: ChatContextTrace["outcome"]) {
    if (!this.composition) return undefined;
    return ChatContextTrace.safeParse({
      ...this.composition,
      calls: this.calls,
      omitted: this.omitted,
      outcome,
    }).data;
  }
}
