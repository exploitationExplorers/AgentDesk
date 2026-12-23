import { amountSubject } from "./memory-amount-scope";
import { fieldProposal } from "./memory-document-fields";

const chinese =
  /^(?<name>.{1,80}?)\s*(?<condition>金额.{1,78}?元)[，,]?\s*由(?<owner>.{1,80}?)(?<predicate>审批|审核|负责|管理|维护|执行|处理)$/u;
const english =
  /^(?<name>.{1,80}?) (?<condition>(?:at most|at least|over|under) cny\s*[\d,.]+(?: and (?:at most|at least|over|under) cny\s*[\d,.]+)?) (?:is|are) (?<predicate>approved|reviewed|owned|managed|maintained|processed) by (?<owner>.{1,80})$/iu;

export function hasAmountQualifier(text: string) {
  return /金额.{0,30}\d|\b(?:over|under|at least|at most)\s+(?:[a-z]{3}\s*)?\d|\d\s*元|[≤≥]|\b(?:cny|usd|eur)\s*\d/iu.test(
    text,
  );
}

export function scopedProposal(
  name: string,
  condition: string,
  predicate: string,
  owner: string,
  quote: string,
  line: number,
) {
  if (
    /^(?:该|此|其|上述|它|it$|this\b|that\b)|[和与及]|金额|\b(?:over|under|at least|at most)\b/iu.test(
      name,
    ) ||
    /[和与及]/u.test(owner)
  )
    return;
  if (/\b(?:and|or|but)\b|[且或]/iu.test(name) || /[且或]/u.test(owner)) return;
  const subject = amountSubject(name, condition);
  if (!subject) return;
  const proposal = fieldProposal(name, predicate, owner, quote, line);
  if (proposal) return { ...proposal, subject };
}

export function amountProposal(text: string, quote: string, line: number) {
  const fields = (chinese.exec(text) ?? english.exec(text))?.groups;
  if (!fields?.name || !fields.condition || !fields.predicate || !fields.owner) return;
  return scopedProposal(
    fields.name,
    fields.condition,
    fields.predicate.toLowerCase(),
    fields.owner,
    quote,
    line,
  );
}
