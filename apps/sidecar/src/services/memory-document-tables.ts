import { scopedProposal } from "./memory-document-amounts";
import type { Proposal } from "./memory-document-extraction";
import { fieldPredicate, fieldProposal } from "./memory-document-fields";
import { canonical } from "./memory-os-relations";

// Never discard an unknown column: it could qualify the entire policy.
const subjectHeaders = new Set([
  "业务",
  "业务事项",
  "事项",
  "流程",
  "实体",
  "名称",
  "标准名称",
  "业务名称",
  "process",
  "entity",
  "subject",
  "name",
  "canonical name",
  "task",
]);
function cells(line: string) {
  const text = line.trim().replace(/^\||\|$/gu, "");
  return text.split("|").map((value) => value.trim());
}

export function tableHeader(header: string, divider: string) {
  const labels = cells(header).map(canonical);
  const separators = cells(divider);
  if (
    (labels.length !== 2 && labels.length !== 3) ||
    separators.length !== labels.length ||
    !separators.every((value) => /^:?-{3,}:?$/u.test(value))
  )
    return;
  const subjectIndex = labels.findIndex((label) => subjectHeaders.has(label));
  if (subjectIndex === -1) return;
  const conditionIndex = labels.findIndex((label) =>
    ["条件", "金额条件", "condition", "amount"].includes(label),
  );
  if ((labels.length === 3) !== (conditionIndex !== -1)) return;
  const objectIndex = labels.findIndex(
    (_, index) => index !== subjectIndex && index !== conditionIndex,
  );
  const predicate = fieldPredicate(labels[objectIndex] ?? "");
  if (!predicate || (predicate === "alias" && conditionIndex !== -1)) return;
  return { subjectIndex, predicate, objectIndex, conditionIndex, columns: labels.length };
}

type TableHeader = NonNullable<ReturnType<typeof tableHeader>>;

export function tableProposal(
  header: TableHeader,
  quote: string,
  line: number,
): Proposal | undefined {
  const values = cells(quote);
  const subject = values[header.subjectIndex];
  const object = values[header.objectIndex];
  if (values.length !== header.columns || !subject || !object) return;
  if (header.conditionIndex === -1)
    return fieldProposal(subject, header.predicate, object, quote, line);
  return scopedProposal(
    subject,
    values[header.conditionIndex] ?? "",
    header.predicate,
    object,
    quote,
    line,
  );
}
