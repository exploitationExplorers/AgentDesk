import type { Proposal } from "./memory-document-extraction";
import { parseAssignment } from "./memory-os-relations";

interface Section {
  depth: number;
  kind: "project" | "module";
  name: string | undefined;
}

const heading = /^(#{1,6})\s+(项目|project|模块|module)\s*[:：]\s*(.*)$/iu;
const label = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._-]{0,35}$/u;
const reserved = /[【】]/u;

// These labels distinguish business entities in personal documents, never access rights.
export class DocumentDomain {
  private sections: Section[] = [];

  heading(line: string) {
    const depth = /^(#{1,6})(?:\s+|$)/u.exec(line)?.[1]?.length;
    if (!depth) return;
    this.sections = this.sections.filter((section) => section.depth < depth);
    const match = heading.exec(line);
    if (!match) return;
    const kind = /^(项目|project)$/iu.test(match[2]!) ? "project" : "module";
    const value = match[3]!
      .replace(/\s+#+$/u, "")
      .trim()
      .normalize("NFKC");
    this.sections.push({ depth, kind, name: label.test(value) ? value : undefined });
  }

  qualify(item: Proposal): Proposal | undefined {
    if (reserved.test(item.subject) || reserved.test(item.object)) return;
    if (!this.sections.length) return item;
    const projectIndex = this.sections.findLastIndex((section) => section.kind === "project");
    const current = this.sections.slice(Math.max(0, projectIndex));
    if (current.some((section) => !section.name)) return;
    const project = current.find((section) => section.kind === "project")?.name;
    const modules = current
      .filter((section) => section.kind === "module")
      .map((section) => section.name);
    const prefix = `【${project ?? ""}${modules.length ? "/" + modules.join("/") : ""}】`;
    const subject = prefix + item.subject;
    const object = item.kind === "alias" ? prefix + item.object : item.object;
    if (subject.length > 120 || object.length > 120) return;
    if (item.kind === "relation") {
      const text = /^[a-z]+$/iu.test(item.predicate)
        ? `${subject} is ${item.predicate} by ${object}.`
        : `${subject}由${object}${item.predicate}。`;
      if (!parseAssignment(text, item.id)) return;
    }
    return { ...item, subject, object };
  }
}

export function domainPrefix(subject: string) {
  return /^【[^【】]+】/u.exec(subject)?.[0] ?? "";
}
