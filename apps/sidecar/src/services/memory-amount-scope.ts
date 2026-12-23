import { canonical } from "./memory-os-relations";

const operators = new Map([
  ["不超过", "≤"],
  ["至多", "≤"],
  ["<=", "≤"],
  ["≤", "≤"],
  ["at most", "≤"],
  ["低于", "<"],
  ["少于", "<"],
  ["<", "<"],
  ["under", "<"],
  ["超过", ">"],
  ["高于", ">"],
  [">", ">"],
  ["over", ">"],
  ["不少于", "≥"],
  ["至少", "≥"],
  [">=", "≥"],
  ["≥", "≥"],
  ["at least", "≥"],
]);

const yuan =
  /^(?:金额)?\s*(不超过|至多|低于|少于|超过|高于|不少于|至少|<=|>=|[<>≤≥])\s*([\d,.]+)\s*元$/u;
const cny = /^(?:amount )?(at most|at least|over|under|<=|>=|[<>≤≥])\s*cny\s*([\d,.]+)$/u;
const decimal = /^(?:\d{1,12}|[1-9]\d{0,2}(?:,\d{3}){1,3})(?:\.\d{1,2})?$/u;
const storedScope =
  /^(.+) (\[CNY ([<>≤≥]) (\d{1,12}(?:\.\d{1,2})?)(?: & ([≤<]) (\d{1,12}(?:\.\d{1,2})?))?\])$/u;

function parseBound(value: string) {
  const match = yuan.exec(value) ?? cny.exec(value);
  if (!match?.[1] || !match[2] || !decimal.test(match[2])) return;
  const operator = operators.get(match[1]);
  if (!operator) return;
  const amount = match[2]
    .replaceAll(",", "")
    .replace(/^0+(?=\d)/u, "")
    .replace(/(\.\d)0$/u, "$1")
    .replace(/\.0$/u, "");
  return { operator, amount, lower: operator === ">" || operator === "≥" };
}

// Convert each boundary to the first or last eligible cent without floating point rounding.
function inclusiveCents(operator: string, amount: string) {
  const [whole, fraction = ""] = amount.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return cents + (operator === ">" ? 1 : operator === "<" ? -1 : 0);
}

// Keep old one-sided subjects stable. Two-sided bounds are always stored lower first.
export function amountSubject(name: string, condition: string) {
  const parts = canonical(condition).split(/\s*(?:并且|且|\band\b)\s*/u);
  if (parts.length > 2) return;
  const first = parseBound(parts[0] ?? "");
  if (!first) return;
  if (parts.length === 1) {
    if (inclusiveCents(first.operator, first.amount) < 0) return;
    return `${name} [CNY ${first.operator} ${first.amount}]`;
  }
  const second = parseBound(parts[1] ?? "");
  if (!second || first.lower === second.lower) return;
  const [lower, upper] = first.lower ? [first, second] : [second, first];
  if (inclusiveCents(lower.operator, lower.amount) > inclusiveCents(upper.operator, upper.amount))
    return;
  const subject = `${name} [CNY ${lower.operator} ${lower.amount} & ${upper.operator} ${upper.amount}]`;
  // A longer subject would be silently omitted from the historical relation projection.
  if (subject.length <= 120) return subject;
}

export function amountScope(subject: string) {
  const match = storedScope.exec(subject);
  const unqualified = { name: subject, suffix: "", min: 0, max: Infinity };
  if (!match?.[1] || !match[3] || !match[4]) return unqualified;
  const lower = match[3] === ">" || match[3] === "≥";
  if (!lower && match[5]) return unqualified;
  const bound = inclusiveCents(match[3], match[4]);
  const min = lower ? bound : 0;
  const max = match[5] && match[6] ? inclusiveCents(match[5], match[6]) : lower ? Infinity : bound;
  if (min > max) return unqualified;
  return { name: match[1], suffix: ` ${match[2]}`, min, max };
}

export function scopeMatch(left: string, right: string) {
  const a = amountScope(left);
  const b = amountScope(right);
  if (canonical(a.name) !== canonical(b.name) || a.min > b.max || b.min > a.max) return "disjoint";
  return a.min === b.min && a.max === b.max ? "equal" : "overlap";
}
