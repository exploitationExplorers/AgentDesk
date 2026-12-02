import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  ProjectKnowledgeConflict,
  ProjectKnowledgeConflictDecisionInput,
  ProjectKnowledgeConflictInput,
  ProjectKnowledgeEntry,
} from "@agentdesk/shared";
import { Badge, Button, Label, Spinner, Textarea } from "@agentdesk/ui";
import { ProjectKnowledgeConflictForm } from "./ProjectKnowledgeConflictForm";
import { projectKnowledgeConflictsApi } from "./project-knowledge-api";

function ConflictCard({
  conflict,
  onChanged,
}: {
  conflict: ProjectKnowledgeConflict;
  onChanged: () => Promise<void>;
}) {
  const { t, i18n } = useTranslation("projects");
  const reasonId = useId();
  const [preferredEntryId, setPreferredEntryId] = useState("");
  const [reason, setReason] = useState("");
  const decide = useMutation({
    mutationFn: (input: ProjectKnowledgeConflictDecisionInput) =>
      projectKnowledgeConflictsApi.decide(conflict.projectId, conflict.id, input),
    onSettled: onChanged,
  });
  const preferred = conflict.evidence.find(
    (source) => source.entryId === conflict.decision?.preferredEntryId,
  );
  return (
    <article className="min-w-0 space-y-3 rounded-xl border border-border p-4">
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 break-words text-sm font-semibold">{conflict.topic}</h3>
        <Badge tone={conflict.status === "pending" ? "warning" : undefined}>
          {t(`knowledgeConflict.status.${conflict.status}`)}
        </Badge>
      </header>
      <fieldset className="grid gap-3 md:grid-cols-2" disabled={decide.isPending}>
        <legend className="sr-only">
          {conflict.status === "pending"
            ? t("knowledgeConflict.choosePreferredSource")
            : t("knowledgeConflict.evidence")}
        </legend>
        {conflict.evidence.map((source) => (
          <label
            key={source.entryId}
            className="min-w-0 rounded-lg border border-border bg-surface-2 p-3 text-sm has-[:checked]:border-brand"
          >
            <span className="flex items-start gap-2 font-medium">
              {conflict.status === "pending" && (
                <input
                  className="mt-1 accent-brand"
                  type="radio"
                  name={`preferred-${conflict.id}`}
                  checked={preferredEntryId === source.entryId}
                  onChange={() => setPreferredEntryId(source.entryId)}
                  aria-label={t("knowledgeConflict.prefer", {
                    title: source.title,
                    version: source.version,
                  })}
                />
              )}
              <span className="min-w-0 break-words">
                {source.title} · v{source.version}
              </span>
            </span>
            <span className="mt-1 block break-all text-xs text-muted">{source.source}</span>
            <span className="mt-2 block whitespace-pre-wrap break-words">{source.excerpt}</span>
          </label>
        ))}
      </fieldset>
      {conflict.status === "pending" && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (preferredEntryId && reason.trim()) decide.mutate({ preferredEntryId, reason });
          }}
        >
          <Label htmlFor={reasonId}>{t("knowledgeConflict.reason")}</Label>
          <Textarea
            id={reasonId}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            required
            maxLength={500}
            disabled={decide.isPending}
          />
          <Button
            type="submit"
            disabled={!preferredEntryId || !reason.trim()}
            loading={decide.isPending}
          >
            {t("knowledgeConflict.confirm")}
          </Button>
        </form>
      )}
      {conflict.decision && preferred && (
        <div className="rounded-lg bg-surface-2 p-3 text-sm">
          <p className="font-medium">
            {t(
              conflict.status === "superseded"
                ? "knowledgeConflict.previousDecision"
                : "knowledgeConflict.decision",
              { title: preferred.title, version: preferred.version },
            )}
          </p>
          <p className="mt-1 whitespace-pre-wrap break-words text-muted">
            {conflict.decision.reason}
          </p>
          <time className="mt-1 block text-xs text-muted" dateTime={conflict.decision.decidedAt}>
            {new Date(conflict.decision.decidedAt).toLocaleString(i18n.resolvedLanguage)}
          </time>
        </div>
      )}
      {decide.error && (
        <p role="alert" className="text-sm text-danger">
          {decide.error.message}
        </p>
      )}
    </article>
  );
}

export function ProjectKnowledgeConflicts({
  projectId,
  entries,
}: {
  projectId: string;
  entries: readonly ProjectKnowledgeEntry[];
}) {
  const { t } = useTranslation("projects");
  const queryClient = useQueryClient();
  const queryKey = ["project-knowledge-conflicts", projectId];
  const conflicts = useQuery({
    queryKey,
    queryFn: () => projectKnowledgeConflictsApi.list(projectId),
  });
  const [reporting, setReporting] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const report = useMutation({
    mutationFn: (input: ProjectKnowledgeConflictInput) =>
      projectKnowledgeConflictsApi.report(projectId, input),
    onSuccess: async () => {
      await refresh();
      setReporting(false);
    },
    onError: () => queryClient.invalidateQueries({ queryKey: ["project-knowledge", projectId] }),
  });
  const canReport = entries.filter(({ approvedVersion }) => approvedVersion !== null).length >= 2;
  return (
    <section className="space-y-3" aria-label={t("knowledgeConflict.title")}>
      {reporting ? (
        <ProjectKnowledgeConflictForm
          entries={entries}
          pending={report.isPending}
          onReport={report.mutate}
          onCancel={() => setReporting(false)}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={!canReport}
            onClick={() => {
              report.reset();
              setReporting(true);
            }}
          >
            {t("knowledgeConflict.report")}
          </Button>
          {!canReport && (
            <p className="text-sm text-muted">{t("knowledgeConflict.requiresSources")}</p>
          )}
        </div>
      )}
      {reporting && report.error && (
        <p role="alert" className="text-sm text-danger">
          {report.error.message}
        </p>
      )}
      {conflicts.isPending && <Spinner />}
      {conflicts.isError && (
        <div className="flex items-center gap-2" role="alert">
          <p className="text-sm text-danger">{conflicts.error.message}</p>
          <Button size="sm" variant="secondary" onClick={() => void conflicts.refetch()}>
            {t("knowledgeConflict.retry")}
          </Button>
        </div>
      )}
      {conflicts.data?.length === 0 && (
        <p className="text-sm text-muted">{t("knowledgeConflict.empty")}</p>
      )}
      {conflicts.data?.map((conflict) => (
        <ConflictCard key={conflict.id} conflict={conflict} onChanged={refresh} />
      ))}
    </section>
  );
}
