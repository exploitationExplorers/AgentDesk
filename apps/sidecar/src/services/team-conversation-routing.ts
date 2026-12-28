import { isSimpleQuestion } from "@agentdesk/agent-core";
import type { TeamConversationInput, TeamConversationRouting } from "@agentdesk/shared";
import { canRecallMemory } from "./memory-safety";

const continuation =
  /^(?:请)?(?:继续|接着|确认|好的?[，,。！!\s]|同意|照做|上一[条轮次]|刚才|那[么个]?|再说|还有呢|然后呢|go on\b|continue\b|yes\b|confirm\b|what about\b|which\b)/iu;
const command =
  /^(?:(?:请你|请|帮我|麻烦|现在|直接|给我)\s*)*(?:修改|调整|更新|实现|新增|创建|修复|开发|提交|生成任务|删除|执行|重排|移动|替换|更改|发布|导入|上线|部署|撤销|[把将].{1,80}(?:改|移|排|放|设)|(?:please )?(?:change|update|replace|fix|create|implement|move|set|delete|reorder)\b)/iu;
const questionOrVeto =
  /[?？]|(?:不要|无需|别执行|不执行|仅咨询|只问|如何|怎么|为什么|能否|可否|是否|不需要|解释一下|do not|don't|how to|without executing)/iu;
const analysis =
  /分析|比较|评估|推理|复核|审查|诊断|架构|风险|为什么|原因|\b(?:analy[sz]e|compare|evaluate|why|review|diagnose)\b/iu;
const unrelated = /(?:天气|旅游|好玩|适合打球|适合旅行|美食|景点|穿什么|weather|sightseeing)/iu;
const formatting =
  /^(?:(?:请|只|仅|用|按|以|帮我|再|直接|给我|输出|回答|返回|列成|整理成|使用|展示|给出|列出|的|方式|形式|格式|表格|分点|一句话|阿拉伯数字|数字|中文|英文|简短|简洁|说明|即可|markdown|json|\s)+|(?:answer|reply|return) (?:with |in )?(?:numbers?|digits?|a table|json)(?: only)?)$/iu;

// Search text only. Keep user constraints, negations and the original message intact for inference.
export function recallQuery(question: string) {
  if (!canRecallMemory(question)) return "";
  const text = question
    .split(/[，,。！？!?；;\n]|(?:然后|再说|另外|顺便)/u)
    .map((part) =>
      part.trim().replace(/^(?:请)?(?:继续|接着|按表列出|按表列|用表格列出|请用表格回答)\s*/u, ""),
    )
    .filter(
      (part) =>
        part &&
        !unrelated.test(part) &&
        !formatting.test(part) &&
        !/^(确认|好的?|同意|照做|继续|continue|yes|confirm)$/iu.test(part),
    )
    .map((part) =>
      part.replaceAll("厂牌", "品牌").replaceAll("牌子", "品牌").replaceAll("品牌列表", "品牌"),
    )
    .join(" ")
    .trim();
  // Sentence punctuation matters to the embedding model.
  return text && /[?？]/u.test(question) ? text + (question.includes("？") ? "？" : "?") : text;
}

const acknowledgement = /^(?:确认|同意|照做|好的?|yes|confirm)[!！。.]?$/iu;
const switchTopic =
  /^(?:换个?话题|另一个问题|新话题|说点别的|new topic\b|change (?:the )?subject\b)/iu;
const dependent =
  /^(?:请)?(?:继续|接着|接着说|继续说|继续讲|展开说说|详细说说|再详细(?:点|一点)|还有呢|然后呢|为什么|怎么办|那(?:么)?(?:它|这个|那个|它们|这些)呢|(?:那|那么)?(?:具体|详细|风险|原因|依据|来源|下一步|第二个)呢|go on|continue|tell me more|why|what next)[?？!！。.]*$/iu;
const relative =
  /^(?:which\b|what about (?:it|them)\b|上一[条轮次]|刚才|(?:那|那么)?(?:它|这个|那个|它们|这些))/iu;

export function isContinuation(q: string) {
  return (
    dependent.test(q) ||
    formatting.test(q) ||
    (/^(?:请)?(?:继续|接着)[，,\s]/u.test(q) && !recallQuery(q) && !unrelated.test(q))
  );
}

// A request can carry four turns. Never scan through a topic boundary or use a
// previous assistant's answer as a search term, project fact or approval.
function previousSubject(history: TeamConversationInput["history"]) {
  for (let i = history.length - 1; i >= 0; i--) {
    const q = history[i]!.question.trim();
    if (
      !canRecallMemory(q) ||
      isSimpleQuestion(q) ||
      acknowledgement.test(q) ||
      unrelated.test(q) ||
      switchTopic.test(q) ||
      (command.test(q) && !questionOrVeto.test(q))
    )
      return;
    if (isContinuation(q)) continue;
    const query = recallQuery(q);
    return query ? { question: q, query } : undefined;
  }
}

export function conversationRoute(input: TeamConversationInput) {
  const q = input.question.trim();
  const quick = isSimpleQuestion(q);
  const ack = acknowledgement.test(q);
  const safe = canRecallMemory(q);
  const boundary = unrelated.test(q) || switchTopic.test(q);
  const repeat = safe && !boundary && isContinuation(q);
  const follow = continuation.test(q) || repeat || ack || relative.test(q);
  const proposal = !follow && safe && command.test(q) && !questionOrVeto.test(q);
  const subject =
    input.includeKnowledge && safe && !boundary && !ack && (repeat || relative.test(q))
      ? previousSubject(input.history)
      : undefined;
  const search = quick || ack || !input.includeKnowledge || repeat ? "" : recallQuery(q);
  const query = search || subject?.query || "";
  const route: TeamConversationRouting["route"] = quick
    ? "quick"
    : follow
      ? "followup"
      : proposal
        ? "proposal"
        : analysis.test(q) || !query
          ? "analysis"
          : "recall";
  const continuity: TeamConversationRouting["continuity"] = subject
    ? "resumed"
    : repeat && input.includeKnowledge
      ? "missing"
      : input.history.length && (boundary || quick)
        ? "reset"
        : undefined;
  // With knowledge enabled every source must be selected again from current grants.
  // Old clients can still send answer text; do not forward it to the model.
  const history = subject
    ? [{ question: subject.question }]
    : input.includeKnowledge || boundary || quick || ack || !safe
      ? []
      : input.history.slice(
          input.history.findLastIndex(
            (turn) =>
              unrelated.test(turn.question) ||
              switchTopic.test(turn.question) ||
              !canRecallMemory(turn.question),
          ) + 1,
        );
  return { route, query, previous: search ? subject?.query : undefined, history, continuity };
}
