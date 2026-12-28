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

export function conversationRoute(input: TeamConversationInput) {
  const q = input.question.trim();
  const quick = isSimpleQuestion(q);
  const follow = continuation.test(q) || /^好的?[。！!]?$/u.test(q);
  const proposal = !follow && command.test(q) && !questionOrVeto.test(q);
  const acknowledgement = /^(?:确认|同意|照做|好的?|yes|confirm)[!！。.]?$/iu.test(q);
  const previous =
    follow && !acknowledgement && !unrelated.test(q) ? input.history.at(-1)?.question : undefined;
  const search = quick || acknowledgement || !input.includeKnowledge ? "" : recallQuery(q);
  const fallback =
    previous && input.includeKnowledge && canRecallMemory(q) ? recallQuery(previous) : undefined;
  const query = search || fallback || "";
  const route: TeamConversationRouting["route"] = quick
    ? "quick"
    : follow
      ? "followup"
      : proposal
        ? "proposal"
        : analysis.test(q) || !query
          ? "analysis"
          : "recall";
  return { route, query, previous: search ? fallback : undefined };
}
