import {
  createMaskStore,
  extractJson,
  maskText,
  quickAnswerModel,
  type completeTextResult,
  type ResolvedModel,
} from "@agentdesk/agent-core";
import {
  AppError,
  ErrorCode,
  teamCan,
  TeamConversationReply,
  TeamConversationResult,
  type TeamConversationInput,
  type TeamDetail,
  type ProjectKnowledgeReference,
} from "@agentdesk/shared";
import { withAbort } from "./public-fetch";
import type { TeamActor, TeamService } from "./team";
import { conversationInstructions, conversationPrompt } from "./team-conversation";
import { conversationRoute, isContinuation } from "./team-conversation-routing";
import { verifyCommandSources } from "./team-command-memory";
import { approvedHandoffs } from "./team-memory";

export async function runConversation(
  team: TeamService,
  actor: TeamActor,
  detail: TeamDetail,
  input: TeamConversationInput,
  model: ResolvedModel,
  complete: typeof completeTextResult,
  signal: AbortSignal,
  started: number,
) {
  const plan = conversationRoute(input);
  const track = input.withMemoryInsights && input.includeKnowledge;
  if (track && !teamCan(detail.room, detail.me, "knowledge"))
    throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
  const resume =
    track &&
    plan.continuity === "missing" &&
    input.history.every((turn) => isContinuation(turn.question.trim()))
      ? input.resumeTopicId
      : undefined;
  const quick = plan.route === "quick";
  const policy = detail.room.access?.revision ?? 0;
  const revoked = new AbortController();
  const deadline = AbortSignal.any([signal, revoked.signal, AbortSignal.timeout(45000)]);
  let sources: ProjectKnowledgeReference[] = [];
  async function validate() {
    deadline.throwIfAborted();
    if ((await team.chat.confirmAccess(actor)) !== policy)
      throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
    if (sources.length)
      verifyCommandSources(
        await team.knowledge.commandSources(actor, input.handoffEnvironment, policy),
        sources,
      );
    deadline.throwIfAborted();
  }
  // Local policy changes wake immediately. Other processes and expired sessions need a periodic check.
  let checking = false;
  const check = () => {
    if (checking || deadline.aborted) return;
    checking = true;
    void validate()
      .catch((error) => revoked.abort(error))
      .finally(() => {
        checking = false;
      });
  };
  const detach = team.chat.subscribe(actor.roomId, check);
  const timer = setInterval(check, 1000);
  try {
    await validate();
    const connectors = quick ? undefined : await team.operations.list(actor);
    const restored = resume
      ? await team.knowledge.ledger.resume(actor, input.handoffEnvironment, policy, resume)
      : undefined;
    if (restored) {
      plan.continuity = "resumed";
      plan.history = [{ question: restored.references.map((ref) => ref.title).join(" · ") }];
    }
    const knowledge = plan.query
      ? await withAbort(
          team.knowledge.contextForCommand(
            actor,
            plan.query,
            plan.previous,
            input.handoffEnvironment,
            deadline,
            policy,
          ),
          deadline,
        )
      : restored;
    sources = knowledge?.references ?? [];
    const handoffs =
      plan.query && input.handoffEnvironment
        ? approvedHandoffs(detail, { query: plan.query, environment: input.handoffEnvironment })
        : [];
    const prompt = !connectors
      ? JSON.stringify({ modelId: model.model.id, question: input.question, history: [] })
      : conversationPrompt(
          detail,
          connectors,
          { ...input, history: plan.history },
          model.model.id,
          knowledge?.text,
          handoffs,
        );
    await validate();
    let tokens = 0;
    let reply: TeamConversationResult["reply"];
    try {
      const response = await withAbort(
        complete({
          models: [quickAnswerModel(model, input.question) ?? model],
          systemPrompt:
            conversationInstructions +
            (plan.continuity === "missing"
              ? "\nThe subject is missing. Ask which topic to continue. Do not infer a project fact."
              : "") +
            (plan.continuity === "resumed"
              ? "\nUse the earlier question only to identify the subject. Refer only to currently supplied evidence. If it is missing, say so."
              : "") +
            (plan.route === "proposal"
              ? ""
              : "\nAnswer only. Do not emit a request or suggest an action was authorized.") +
            "\nFor mixed questions, answer each part separately. Do not use project evidence to infer unrelated facts.",
          prompt: maskText(prompt, createMaskStore()),
          signal: deadline,
          maxTokens: 2048,
          maxRetries: 0,
          onUsage(usage) {
            if (Number.isSafeInteger(usage.totalTokens) && usage.totalTokens > 0)
              tokens += usage.totalTokens;
          },
        }),
        deadline,
      );
      if (response.stopReason !== "stop") throw new Error();
      reply = TeamConversationReply.parse(extractJson(response.text));
      if (reply.kind === "request" && plan.route !== "proposal") throw new Error();
    } catch {
      if (revoked.signal.aborted) throw revoked.signal.reason;
      throw new AppError(ErrorCode.IntegrationFailed, "TEAM_CONVERSATION_FAILED");
    }
    await validate();
    const elapsedMs = Math.round(performance.now() - started);
    const memoryReceipt =
      track && (plan.query || restored) && reply.kind === "answer"
        ? await team.knowledge.ledger.record(
            actor,
            input.handoffEnvironment,
            policy,
            sources,
            elapsedMs,
            tokens,
            deadline,
          )
        : undefined;
    if (memoryReceipt) await validate();
    return TeamConversationResult.parse({
      ...(memoryReceipt && { memoryReceipt }),
      reply,
      modelId: model.model.id,
      ...(input.includeKnowledge
        ? { references: sources, ...(handoffs.length ? { handoffs } : {}) }
        : {}),
      ...(input.withRouting
        ? {
            routing: {
              route: plan.route === "proposal" && reply.kind === "answer" ? "analysis" : plan.route,
              hits: sources.length + handoffs.length,
              ...(input.withContinuity && plan.continuity ? { continuity: plan.continuity } : {}),
              elapsedMs,
              ...(tokens ? { tokens } : {}),
            },
          }
        : {}),
    });
  } finally {
    clearInterval(timer);
    detach();
    revoked.abort();
  }
}
