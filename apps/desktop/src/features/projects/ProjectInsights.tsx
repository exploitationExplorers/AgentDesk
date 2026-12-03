import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, ExternalLink, Plus } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Project, ProjectInsight, ProjectInsightInput } from "@agentdesk/shared";
import { Badge, Button, Dialog, Field, Select, Spinner, cn } from "@agentdesk/ui";
import { timeAgo } from "../../lib/format";
import { emptyInsightDraft, InsightSourceForm } from "./insights/InsightSourceForm";
import { InsightSuggestionCard } from "./insights/InsightSuggestionCard";
import { projectInsightsApi } from "./project-insights-api";

export function ProjectInsights({
  projects,
  initialProjectId,
  onClose,
}: {
  projects: Project[];
  initialProjectId?: string;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation("projects");
  const projectSelectId = useId();
  const client = useQueryClient();
  const [projectId, setProjectId] = useState(initialProjectId ?? projects[0]?.id ?? "");
  const [recordId, setRecordId] = useState<string | null>(null);
  const [draft, setDraft] = useState(emptyInsightDraft);
  const [selected, setSelected] = useState<string[]>([]);
  const history = useQuery({
    queryKey: ["project-insights", projectId],
    queryFn: () => projectInsightsApi.list(projectId),
    enabled: !!projectId,
    refetchInterval: (query) =>
      query.state.data?.some((item) => item.status === "analyzing") ? 2000 : false,
  });
  const record = history.data?.find((item) => item.id === recordId);
  const start = useMutation({
    mutationFn: (input: ProjectInsightInput) => projectInsightsApi.start(input),
    onSuccess: (result) => {
      client.setQueryData<ProjectInsight[]>(["project-insights", result.projectId], (old) => [
        result,
        ...(old ?? []).filter((item) => item.id !== result.id),
      ]);
      setRecordId(result.id);
      setSelected([]);
      void client.invalidateQueries({ queryKey: ["tasks"] });
      void client.invalidateQueries({ queryKey: ["conversations"] });
    },
  });
  const createTasks = useMutation({
    mutationFn: ({ recordId, suggestionIds }: { recordId: string; suggestionIds: string[] }) =>
      projectInsightsApi.createTasks(recordId, suggestionIds),
    onSuccess: async () => {
      setSelected([]);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["project-insights", projectId] }),
        client.invalidateQueries({ queryKey: ["tasks"] }),
        client.invalidateQueries({ queryKey: ["conversations"] }),
      ]);
    },
  });
  const reset = () => {
    setRecordId(null);
    setSelected([]);
    start.reset();
    createTasks.reset();
  };
  const retry = (item: ProjectInsight) => {
    reset();
    setDraft({ title: item.title, sourceUrl: item.sourceUrl ?? "", sourceText: item.sourceText });
  };
  const busy = start.isPending || createTasks.isPending;
  return (
    <Dialog
      open
      closeLabel={t("common.close")}
      lang={i18n.resolvedLanguage}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      title={t("insights.title")}
      description={t("insights.description")}
      className="w-[min(1100px,95vw)]"
    >
      <div className="grid gap-4">
        <Field label={t("insights.project")} htmlFor={projectSelectId}>
          <Select
            id={projectSelectId}
            value={projectId}
            disabled={busy}
            onChange={(event) => {
              setProjectId(event.target.value);
              reset();
            }}
          >
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid min-h-0 gap-5 md:grid-cols-[200px_minmax(0,1fr)]">
          <aside className="space-y-3" aria-label={t("insights.history")}>
            <Button
              size="sm"
              variant="secondary"
              className="w-full"
              disabled={busy}
              onClick={() => {
                reset();
                setDraft(emptyInsightDraft);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              {t("insights.newAnalysis")}
            </Button>
            <p className="text-xs text-subtle">{t("insights.historyHint")}</p>
            {history.isLoading && <Spinner />}
            {history.error && (
              <p role="alert" className="text-xs text-danger">
                {history.error.message}
              </p>
            )}
            {(history.data ?? []).map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={busy}
                onClick={() => {
                  setRecordId(item.id);
                  setSelected([]);
                  start.reset();
                  createTasks.reset();
                }}
                className={cn(
                  "w-full rounded-lg border p-3 text-left text-xs hover:bg-surface-2",
                  item.id === recordId && "border-brand bg-surface-2",
                )}
              >
                <span className="block truncate font-medium">{item.title}</span>
                <span className="mt-1 block text-subtle">
                  {t(`insights.status.${item.status}`)} ·{" "}
                  {timeAgo(item.createdAt, i18n.resolvedLanguage)}
                </span>
              </button>
            ))}
            {!history.isLoading && !history.error && history.data?.length === 0 && (
              <p className="text-xs text-subtle">{t("insights.historyEmpty")}</p>
            )}
          </aside>
          <div className="min-w-0">
            {!record ? (
              <InsightSourceForm
                projectId={projectId}
                draft={draft}
                pending={start.isPending}
                error={start.error}
                onDraftChange={setDraft}
                onSubmit={start.mutate}
              />
            ) : (
              <div className="grid gap-4">
                <div className="flex flex-wrap items-center gap-2">
                  <BookOpen className="h-4 w-4 text-brand" />
                  <h3 className="text-sm font-semibold">{record.title}</h3>
                  <Badge
                    tone={
                      record.status === "failed"
                        ? "danger"
                        : record.status === "ready"
                          ? "success"
                          : "info"
                    }
                  >
                    {t(`insights.status.${record.status}`)}
                  </Badge>
                </div>
                <div className="rounded-xl border bg-surface-2/40 p-3 text-xs leading-5">
                  <p className="font-medium">{t("insights.source")}</p>
                  {record.sourceUrl ? (
                    <a
                      href={record.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 flex items-start gap-1 break-all text-brand"
                    >
                      <ExternalLink className="mt-1 h-3 w-3 shrink-0" />
                      {record.sourceUrl}
                    </a>
                  ) : (
                    <p className="text-muted">{t("insights.pastedSource")}</p>
                  )}
                  <details className="mt-2">
                    <summary className="cursor-pointer text-muted">
                      {t("insights.originalSource")}
                    </summary>
                    <pre className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap break-words font-sans text-muted">
                      {record.sourceText}
                    </pre>
                  </details>
                </div>
                {record.status === "analyzing" && (
                  <div
                    role="status"
                    className="flex items-start gap-2 rounded-xl border p-4 text-sm"
                  >
                    <Spinner />
                    <p>
                      {t("insights.working")}
                      <span className="mt-1 block text-xs text-muted">
                        {t("insights.background")}
                      </span>
                    </p>
                  </div>
                )}
                {record.status === "failed" && (
                  <div
                    role="alert"
                    className="space-y-3 rounded-xl border border-danger/30 p-3 text-xs"
                  >
                    <p className="text-danger">{record.error ?? t("insights.status.failed")}</p>
                    <Button size="sm" variant="secondary" onClick={() => retry(record)}>
                      {t("insights.retry")}
                    </Button>
                  </div>
                )}
                {record.status === "ready" && (
                  <>
                    <p className="whitespace-pre-wrap text-sm leading-6">{record.summary}</p>
                    <details className="rounded-xl border p-3 text-xs">
                      <summary className="cursor-pointer font-medium">
                        {t("insights.reviewedFiles", { count: record.reviewedFiles.length })}
                      </summary>
                      <p className="my-2 leading-5 text-muted">{t("insights.reviewedFilesHint")}</p>
                      <ul className="space-y-1 break-all font-mono text-muted">
                        {record.reviewedFiles.map((path) => (
                          <li key={path}>{path}</li>
                        ))}
                      </ul>
                    </details>
                    <div className="space-y-3">
                      {record.suggestions.map((suggestion) => (
                        <InsightSuggestionCard
                          key={suggestion.id}
                          suggestion={suggestion}
                          selected={selected.includes(suggestion.id)}
                          disabled={createTasks.isPending}
                          onSelect={(checked) =>
                            setSelected((current) =>
                              checked
                                ? [...current, suggestion.id]
                                : current.filter((id) => id !== suggestion.id),
                            )
                          }
                        />
                      ))}
                    </div>
                    {record.suggestions.length === 0 && (
                      <p className="text-sm text-muted">{t("insights.noSuggestions")}</p>
                    )}
                    {createTasks.error && (
                      <p role="alert" className="text-xs text-danger">
                        {createTasks.error.message}
                      </p>
                    )}
                    {createTasks.isSuccess && (
                      <p role="status" className="text-xs text-success">
                        {t("insights.tasksCreated", { count: createTasks.data.length })}
                      </p>
                    )}
                    <div className="sticky bottom-0 border-t bg-surface py-3">
                      <Button
                        loading={createTasks.isPending}
                        disabled={selected.length === 0 || createTasks.isPending}
                        onClick={() =>
                          createTasks.mutate({ recordId: record.id, suggestionIds: selected })
                        }
                      >
                        {t("insights.createTasks", { count: selected.length })}
                      </Button>
                      <p className="mt-2 text-xs text-subtle">{t("insights.taskHint")}</p>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
