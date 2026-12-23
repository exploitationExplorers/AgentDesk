import { randomUUID } from "node:crypto";
import { AppError, ErrorCode, MemoryDocumentCandidate } from "@agentdesk/shared";
import { tableHeader, tableProposal } from "./memory-document-tables";
import { amountProposal, hasAmountQualifier } from "./memory-document-amounts";
import { DocumentDomain } from "./memory-document-domain";
import { DocumentContext } from "./memory-document-context";
import { canonical } from "./memory-os-relations";

export const Proposal = MemoryDocumentCandidate.omit({
  revision: true,
  blocked: true,
  conflicts: true,
  decision: true,
});
export type Proposal = Pick<MemoryDocumentCandidate, keyof typeof Proposal.shape>;

const alias =
  /^([^()（）。，,;；]{1,80}?)[（(]\s*(?:又称|别名[:：]?|简称|also known as |aka )\s*([^()（）。，,;；]{1,80})[)）]$/iu;
const marker = /^(?:[-*+] |\d+[.)]\s+)/u;

function parseSentence(
  context: DocumentContext,
  quote: string,
  line: number,
): Proposal | undefined {
  const text = quote.replace(/[。.]$/u, "").trim();
  if (hasAmountQualifier(text)) {
    context.resetParagraph();
    return amountProposal(text, quote, line);
  }
  const match = alias.exec(text);
  const subject = match?.[1]?.trim();
  const object = match?.[2]?.trim();
  if (subject && object && canonical(subject) !== canonical(object)) {
    context.resetParagraph();
    return { id: randomUUID(), kind: "alias", subject, predicate: "alias", object, line, quote };
  }
  if (/[()（）`<>|]|\b(?:and|but)\b|(?:且|但是|或者)/iu.test(text)) {
    context.resetParagraph();
    return;
  }
  return context.assignment(quote, line);
}

// Treat examples in code fences, headings, and quotations as context, not policy.
export function extractDocument(content: string) {
  const context = new DocumentContext();
  const domain = new DocumentDomain();
  const proposals: Proposal[] = [];
  let fence: string | undefined;
  const lines = content.split(/\r\n?|\n/u);
  let header: ReturnType<typeof tableHeader>;
  function add(proposal: Proposal | undefined) {
    if (!proposal) return;
    const qualified = domain.qualify(proposal);
    if (!qualified) return;
    proposals.push(qualified);
    if (proposals.length > 200)
      throw new AppError(ErrorCode.BadRequest, "MEMORY_DOCUMENT_TOO_MANY_CANDIDATES");
  }
  let comment = false;
  for (const [index, source] of lines.entries()) {
    const line = source.trim();
    if (fence) {
      if (line.startsWith(fence) && /^(?:`+|~+)$/u.test(line)) fence = undefined;
      continue;
    }
    if (comment || line.includes("<!--")) {
      comment =
        line.lastIndexOf("<!--") > line.lastIndexOf("-->") || (comment && !line.includes("-->"));
      context.resetParagraph();
      header = undefined;
      continue;
    }
    if (!line.includes("|") || /^(?: {4}|\t|\s*[#>])/u.test(source)) header = undefined;
    fence = /^(?:`{3,}|~{3,})/u.exec(line)?.[0];
    if (fence || !line || line.startsWith(">") || /^(?: {4}|\t)/u.test(source)) {
      header = undefined;
      context.resetParagraph();
      continue;
    }
    if (line.startsWith("#")) {
      domain.heading(line);
      context.heading(line);
      continue;
    }
    if (context.excluded) continue;
    if (line.includes("|")) {
      context.resetParagraph();
      const next = lines[index + 1];
      if (next && next.includes("|") && /^[:|\s-]+$/u.test(next)) header = tableHeader(line, next);
      else if (header) add(tableProposal(header, line, index + 1));
      continue;
    }
    if (marker.test(line)) context.resetParagraph();
    for (const sentence of line.replace(marker, "").split(/(?<=[。！？!?])|(?<=\.)\s+|[;；]/u)) {
      const quote = sentence.trim();
      if (!quote || quote.length > 280 || /[!?！？]$/u.test(quote)) {
        context.resetParagraph();
        continue;
      }
      add(parseSentence(context, quote, index + 1));
    }
  }
  return proposals.sort(
    (left, right) => Number(left.kind === "relation") - Number(right.kind === "relation"),
  );
}
