import { randomUUID } from "node:crypto";
import type { Proposal } from "./memory-document-extraction";
import { canonical, parseAssignment } from "./memory-os-relations";

const predicates = new Map([
  ["审批人", "审批"],
  ["审批方", "审批"],
  ["审核人", "审核"],
  ["负责人", "负责"],
  ["维护人", "维护"],
  ["处理人", "处理"],
  ["执行人", "执行"],
  ["管理人", "管理"],
  ["approver", "approved"],
  ["reviewer", "reviewed"],
  ["owner", "owned"],
  ["maintainer", "maintained"],
  ["processor", "processed"],
  ["manager", "managed"],
  ["别名", "alias"],
  ["英文名", "alias"],
  ["简称", "alias"],
  ["alias", "alias"],
  ["english name", "alias"],
]);

export function plainName(name: string) {
  return (
    name.length <= 80 &&
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._-]*$/u.test(name) &&
    !/(?:由|临时|仅限|待定|暂未|无需|例外|如果|除外|或|超过|以下|以上|期间|[年月日]起|\b(?:if|when|only|except|unless|until|after|before|pending|tbd|none|and|or|not|by)\b)/iu.test(
      name,
    )
  );
}

export function fieldPredicate(label: string) {
  return predicates.get(canonical(label));
}

export function fieldProposal(
  subject: string,
  predicate: string,
  object: string,
  quote: string,
  line: number,
): Proposal | undefined {
  if (!plainName(subject) || !plainName(object)) return;
  const id = randomUUID();
  if (predicate === "alias") {
    if (canonical(subject) === canonical(object)) return;
    return { id, kind: "alias", subject, predicate, object, line, quote };
  }
  const statement = /^[a-z]+$/u.test(predicate)
    ? [subject, "is", predicate, "by", object].join(" ")
    : subject + "由" + object + predicate;
  const parsed = parseAssignment(statement, id);
  if (!parsed || parsed.subject !== subject || parsed.object !== object) return;
  return { id, kind: "relation", subject, predicate, object, line, quote };
}
