import type { Context } from "@mariozechner/pi-ai";
import type { ResolvedModel } from "./llm";

const endpoints = new Set(["https://api.deepseek.com", "https://api.deepseek.com/v1"]);
const models = new Set(["deepseek-flash", "deepseek-v4-pro", "deepseek-v4-flash"]);
const greeting =
  /^(?:你好呀?|您好|嗨|早上好|下午好|晚上好|在吗|谢谢你?|再见|hi|hello|thanks|thank you|good morning)[!！。.?？]*$/iu;
const introduction =
  /^(?:(?:你好[，, ]*)?(?:请问)?你(?:是谁|叫什么名字|能做什么|能帮我做什么|有什么功能|是什么模型)|(?:请)?介绍一下你自己|who are you|what can you do|what is your name)[!！。.?？]*$/iu;
const arithmetic = /^\d{1,4}\s*[+＋×*-]\s*\d{1,4}\s*(?:[=＝]|等于多少|是多少)?[?？]?$/u;

export function isSimpleQuestion(question: string) {
  const text = question.trim();
  return (
    text.length > 0 &&
    text.length <= 48 &&
    [greeting, introduction, arithmetic].some((rule) => rule.test(text))
  );
}

// Only opt in for a self-contained text turn. Keep follow-ups, tools and explicit effort intact.
export function quickAnswerModel(
  candidate: ResolvedModel,
  question: string,
): ResolvedModel | undefined {
  const { model, reasoningEffort } = candidate;
  if (
    model.api !== "openai-completions" ||
    reasoningEffort ||
    model.reasoning ||
    !endpoints.has(model.baseUrl) ||
    !models.has(model.id)
  )
    return;
  if (!isSimpleQuestion(question)) return;
  // pi-ai emits thinking.type=disabled for reasoning-capable DeepSeek models without effort.
  return { ...candidate, model: { ...model, reasoning: true } };
}

export function modelForTurn(candidate: ResolvedModel, { messages }: Context) {
  const last = messages.at(-1);
  if (last?.role !== "user") return candidate.model;
  const content = last.content;
  const text = (
    typeof content === "string"
      ? content
      : content.length === 1 && content[0]?.type === "text"
        ? content[0].text
        : ""
  ).trim();
  return quickAnswerModel(candidate, text)?.model ?? candidate.model;
}
