import { randomUUID } from "node:crypto";
import type { Proposal } from "./memory-document-extraction";
import { fieldPredicate, fieldProposal, plainName } from "./memory-document-fields";
import { parseAssignment } from "./memory-os-relations";

const excludedTitle =
  /临时授权|临时规则|临时安排|示例|例外|草案|草稿|废止|已失效|\b(?:temporary|examples?|exceptions?|drafts?|deprecated|obsolete|revoked)\b/iu;
const explicitTitle = /^(?:流程|业务|事项|process|task|subject)\s*[:：]\s*(.+)$/iu;
const processTitle =
  /^[\p{Script=Han}]{1,32}(?:报销|申请|采购|退款|归档|结算|发货|退货|入库|出库|核销|登记|导入|上传)$/u;
const reference =
  /^(?:该流程|此流程|该事项|该业务|该任务|上述流程|它|it|this (?:process|task)|the process)$/iu;
const ambiguous =
  /^(?:该|此|这些|上述|以上|前者|后者|他们|它们|其|\b(?:this|that|these|those|they|he|she|former|latter)\b)/iu;
const qualifier =
  /(?:临时|暂由|期间|仅限|仅在|超过|以下|以上|例外|分别|以及|、|[&/]|\b(?:temporarily|temporary|when|until|only|during|after|before|pending)\b)/iu;

// State is local to one import. A skipped parent also hides its nested headings.
export class DocumentContext {
  private excludedDepth: number | undefined;
  private section: string | undefined;
  private antecedent: string | undefined;

  get excluded() {
    return this.excludedDepth !== undefined;
  }

  resetParagraph() {
    this.antecedent = undefined;
  }

  heading(line: string) {
    this.resetParagraph();
    this.section = undefined;
    const match = /^(#{1,6})(?:\s+|$)(.*)$/u.exec(line);
    if (!match) return;
    const depth = match[1]!.length;
    if (this.excludedDepth && depth > this.excludedDepth) return;
    const title = match[2]!.replace(/\s+#+$/u, "").trim();
    this.excludedDepth = excludedTitle.test(title) ? depth : undefined;
    if (this.excluded) return;
    const name = explicitTitle.exec(title)?.[1] ?? (processTitle.test(title) ? title : undefined);
    if (name && plainName(name) && !reference.test(name) && !ambiguous.test(name))
      this.section = name;
  }

  assignment(quote: string, line: number): Proposal | undefined {
    const previous = this.antecedent;
    this.resetParagraph();
    if (qualifier.test(quote) || /(?:和|与|及)/u.test(quote)) return;
    const field = /^([^:：]{1,30})[:：]\s*(.+)$/u.exec(quote);
    if (field) {
      const predicate = fieldPredicate(field[1]!);
      if (!this.section || !predicate || predicate === "alias") return;
      return fieldProposal(
        this.section,
        predicate,
        field[2]!.replace(/[。. ]$/u, "").trim(),
        quote,
        line,
      );
    }
    const id = randomUUID();
    const relation = parseAssignment(quote, id);
    if (!relation) return;
    const { predicate, object } = relation;
    const indirect = reference.test(relation.subject);
    const subject = indirect ? previous : relation.subject;
    if (indirect && subject && !plainName(subject)) return;
    if (!subject || ambiguous.test(subject)) return;
    // Only an explicit statement can anchor the next sentence, never a chain of pronouns.
    if (!indirect) this.antecedent = subject;
    return { id, kind: "relation", subject, predicate, object, line, quote };
  }
}
