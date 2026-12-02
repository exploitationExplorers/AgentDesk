import { useQuery } from "@tanstack/react-query";
import { BookOpen, ChevronRight } from "lucide-react";
import { useState } from "react";
import type { ProjectKnowledgeReference } from "@agentdesk/shared";
import { Dialog, Spinner } from "@agentdesk/ui";
import { projectKnowledgeApi } from "../projects/project-knowledge-api";

function KnowledgeReferenceDialog({
  reference,
  onClose,
}: {
  reference: ProjectKnowledgeReference;
  onClose: () => void;
}) {
  const { projectId, entryId, version } = reference;
  const revision = useQuery({
    queryKey: ["project-knowledge-revision", projectId, entryId, version],
    queryFn: () => projectKnowledgeApi.reviewedRevision(projectId, entryId, version),
    retry: false,
  });

  return (
    <Dialog open title={`资料原文 · v${version}`} onOpenChange={(open) => !open && onClose()}>
      <h3 className="break-words text-sm font-semibold">{reference.title}</h3>
      <p className="mt-1 break-all text-xs text-muted">{reference.source}</p>
      {revision.isPending ? (
        <div className="mt-4" role="status" aria-label="正在读取资料原文">
          <Spinner />
        </div>
      ) : revision.isError ? (
        <p className="mt-4 text-sm text-danger" role="alert">
          无法读取此版本的资料原文。
        </p>
      ) : (
        <pre className="mt-4 max-h-[60vh] overflow-auto whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">
          {revision.data.content}
        </pre>
      )}
    </Dialog>
  );
}

export function ChatKnowledgeReferences({
  references,
}: {
  references: readonly ProjectKnowledgeReference[];
}) {
  const [selectedReference, setSelectedReference] = useState<ProjectKnowledgeReference | null>(
    null,
  );
  return (
    <details className="group/references mt-3 border-t border-border pt-2 text-xs">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded px-1 py-1 text-muted hover:text-fg focus-visible:outline focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="size-3 group-open/references:rotate-90" />
        <BookOpen aria-hidden="true" className="size-3.5" />
        本轮检索到的资料（{references.length}）
      </summary>
      <ul className="space-y-2 px-2 pb-1 pt-2">
        {references.map((reference) => (
          <li key={`${reference.entryId}:${reference.version}`}>
            <div className="flex items-baseline gap-2">
              <button
                type="button"
                className="min-w-0 break-words text-left font-medium text-brand hover:underline focus-visible:outline focus-visible:outline-brand"
                onClick={() => setSelectedReference(reference)}
              >
                {reference.title}
              </button>
              <span className="shrink-0 text-muted">v{reference.version}</span>
            </div>
            <div className="break-all text-muted">{reference.source}</div>
          </li>
        ))}
      </ul>
      {selectedReference ? (
        <KnowledgeReferenceDialog
          reference={selectedReference}
          onClose={() => setSelectedReference(null)}
        />
      ) : null}
    </details>
  );
}
