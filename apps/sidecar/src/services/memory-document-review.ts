import { domainPrefix } from "./memory-document-domain";
import { amountScope, scopeMatch } from "./memory-amount-scope";
import { createHash } from "node:crypto";
import type { MemoryDocumentCandidate, MemoryGraphNode } from "@agentdesk/shared";
import { canonical, parseAssignment, responsibilityKey } from "./memory-os-relations";
import type { Proposal } from "./memory-document-extraction";

export function fingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

type Previous = MemoryDocumentCandidate["conflicts"][number];
function previousRule(node: MemoryGraphNode): Previous {
  const { id: nodeId, title, content, sourceEpisodeId, validFrom, invalidAt } = node;
  return { nodeId, title, content, sourceEpisodeId, validFrom, invalidAt };
}

export function decisionTitle(proposal: Proposal) {
  return `${proposal.subject} · ${proposal.predicate}`;
}

export function decisionText(proposal: Proposal) {
  return /^[a-z]+$/iu.test(proposal.predicate)
    ? `${proposal.subject} is ${proposal.predicate} by ${proposal.object}.`
    : `${proposal.subject}由${proposal.object}${proposal.predicate}。`;
}

export function prepareReview(
  nodes: MemoryGraphNode[],
  pending: Proposal[],
  aliases: Map<string, string>,
) {
  const resolve = (value: string) => aliases.get(canonical(value)) ?? value;
  const resolveSubject = (value: string) => {
    const { name, suffix } = amountScope(value);
    return resolve(name) + suffix;
  };
  const resolveOwner = (subject: string, owner: string) => {
    const prefix = domainPrefix(subject);
    const target = aliases.get(canonical(prefix + owner));
    if (!target) return owner;
    const targetPrefix = domainPrefix(target);
    return canonical(targetPrefix) === canonical(prefix)
      ? target.slice(targetPrefix.length)
      : owner;
  };
  const names = new Set(
    pending.filter((item) => item.kind === "alias").map((item) => canonical(item.object)),
  );
  const decisions = nodes
    .filter((node) => node.kind === "decision")
    .map((node) => ({
      node,
      relation: parseAssignment(node.content, node.id),
    }));
  const targets = new Set([...aliases.values()].map(canonical));

  function compare(item: Proposal) {
    const conflicts: Previous[] = [];
    let partial = false;
    const title = canonical(decisionTitle(item));
    for (const { node, relation } of decisions) {
      const match =
        relation && responsibilityKey(relation.predicate) === responsibilityKey(item.predicate)
          ? scopeMatch(resolveSubject(relation.subject), item.subject)
          : "disjoint";
      if (
        relation &&
        match !== "disjoint" &&
        canonical(resolveOwner(relation.subject, relation.object)) !== canonical(item.object)
      ) {
        // Replacing a partially overlapping decision would retire its unaffected range too.
        if (match === "overlap") partial = true;
        conflicts.push(previousRule(node));
      } else if (canonical(node.title) === title && node.content !== decisionText(item)) {
        // A title collision must not silently trigger the store's version replacement.
        conflicts.push(previousRule(node));
      }
    }
    return { partial, conflicts: conflicts.sort((a, b) => a.nodeId.localeCompare(b.nodeId)) };
  }

  return (source: Proposal): MemoryDocumentCandidate => {
    const alias = source.kind === "alias";
    const item = alias
      ? source
      : {
          ...source,
          subject: resolveSubject(source.subject),
          object: resolveOwner(source.subject, source.object),
        };
    const { partial, conflicts } = alias ? { partial: false, conflicts: [] } : compare(item);
    // Keep alias mappings one hop deep. A new name may not redefine an existing mapping.
    const blocked = alias
      ? aliases.has(canonical(source.object)) ||
        targets.has(canonical(source.object)) ||
        aliases.has(canonical(source.subject))
      : partial ||
        names.has(canonical(amountScope(source.subject).name)) ||
        names.has(canonical(domainPrefix(source.subject) + source.object)) ||
        item.subject.length > 120;
    const revision = fingerprint({ item, blocked, conflicts });
    return { ...item, blocked, conflicts, revision, decision: null };
  };
}
