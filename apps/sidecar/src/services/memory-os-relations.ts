import { MemoryRelationCandidate, type MemoryGraphNode } from "@agentdesk/shared";

// Only extract explicit, single-clause assignments. Keep the words in their source
// language so the reviewer can compare them directly with the original statement.
const assignments = [
  /^(?<subject>[^由，。！？；\n]{1,120}?)由(?<object>[^由，。！？；\n]{1,120}?)(?<predicate>审批|审核|负责|管理|维护|执行|处理)$/u,
  /^(?<subject>.{1,120}?)\s+(?:is|are)\s+(?<predicate>approved|reviewed|owned|managed|maintained|processed)\s+by\s+(?<object>.{1,120})$/iu,
];
const uncertain =
  /(?:可能|如果|除非|据说|建议|取消|并非|不是|不|禁止|无需|不能|不得|未由|或由|改由|\b(?:if|may|might|not|never|unless|or|should|except)\b)/iu;

function extractAssignment(node: MemoryGraphNode) {
  if (node.kind !== "decision" || !node.sourceEpisodeId) return;
  return parseAssignment(node.content, node.id);
}

export function parseAssignment(content: string, nodeId: string) {
  const text = content.trim().replace(/[。.]$/u, "");
  if (text.length > 280 || uncertain.test(text) || /[?？!！。;；,，\n]/u.test(text)) return;
  for (const pattern of assignments) {
    const match = pattern.exec(text);
    if (!match?.groups) continue;
    const { subject, predicate, object } = match.groups;
    const candidate = MemoryRelationCandidate.safeParse({
      nodeId,
      subject: subject?.trim(),
      predicate: predicate?.trim(),
      object: object?.trim(),
    });
    if (candidate.success) return candidate.data;
  }
}

export function canonical(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}

// Match equivalent responsibilities without translating the evidence itself.
const responsibilities = new Map([
  ["审批", "approved"],
  ["审核", "reviewed"],
  ["负责", "owned"],
  ["维护", "maintained"],
  ["管理", "managed"],
  ["处理", "processed"],
]);
export function responsibilityKey(predicate: string) {
  const key = canonical(predicate);
  return responsibilities.get(key) ?? key;
}

export function projectDecisionRelations(nodes: MemoryGraphNode[]) {
  const relations: MemoryRelationCandidate[] = [];
  const groups = new Map<string, Map<string, string[]>>();
  function add(key: string, value: string, id: string) {
    const group = groups.get(key) ?? new Map<string, string[]>();
    const ids = group.get(value) ?? [];
    ids.push(id);
    group.set(value, ids);
    groups.set(key, group);
  }
  for (const node of nodes) {
    if (node.kind !== "decision") continue;
    const relation = extractAssignment(node);
    if (relation) {
      relations.push(relation);
      add(
        JSON.stringify([canonical(relation.subject), responsibilityKey(relation.predicate)]),
        canonical(relation.object),
        node.id,
      );
    }
    add(JSON.stringify([canonical(node.title)]), canonical(node.content), node.id);
  }
  // Candidates remain a read-only projection. Multiple sources need not imply a contradiction.
  const unique = new Map<string, { nodeIds: string[] }>();
  for (const group of groups.values()) {
    if (group.size < 2) continue;
    const nodeIds = [...group.values()].flat().sort();
    unique.set(JSON.stringify(nodeIds), { nodeIds });
  }
  return { relations, conflicts: [...unique.values()] };
}
