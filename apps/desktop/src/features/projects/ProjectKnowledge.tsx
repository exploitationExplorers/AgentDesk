import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { currentProjectKnowledgeReview, ProjectKnowledgeSourceConflict } from "@agentdesk/shared";
import type {
  Project,
  ProjectKnowledgeEntry,
  ProjectKnowledgeInput,
  ProjectKnowledgeRevision,
} from "@agentdesk/shared";
import { Badge, Button, Dialog, Input, Segmented, Spinner, cn } from "@agentdesk/ui";
import { ApiError } from "../../lib/http";
import { ProjectKnowledgeEditor } from "./ProjectKnowledgeEditor";
import { ProjectKnowledgeConflicts } from "./ProjectKnowledgeConflicts";
import {
  ProjectKnowledgeReviewDeadline,
  ProjectKnowledgeReviewForm,
  ProjectKnowledgeReviewHistory,
} from "./ProjectKnowledgeReviewControls";
import { projectKnowledgeApi } from "./project-knowledge-api";

function KnowledgeRevision({ revision }: { revision: ProjectKnowledgeRevision }) {
  const { t, i18n } = useTranslation("projects");
  return (
    <div className="min-w-0 space-y-2 rounded-lg border p-3 text-sm">
      <h4 className="font-semibold break-words">
        v{revision.version} · {revision.title}
      </h4>
      <p className="break-all text-xs text-muted">
        {t("knowledge.source", { source: revision.source })}
      </p>
      <time className="text-xs text-muted" dateTime={revision.createdAt}>
        {new Date(revision.createdAt).toLocaleString(i18n.resolvedLanguage)}
      </time>
      <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words font-sans leading-relaxed">
        {revision.content}
      </pre>
    </div>
  );
}

function KnowledgeEntryDetail({
  entry,
  onChanged,
  importedDraft,
  onDraftHandled,
}: {
  entry: ProjectKnowledgeEntry;
  onChanged: (entry: ProjectKnowledgeEntry) => void;
  importedDraft?: ProjectKnowledgeInput;
  onDraftHandled: () => void;
}) {
  const { t } = useTranslation("projects");
  const queryClient = useQueryClient();
  const latest = entry.revisions[entry.revisions.length - 1]!;
  const [selectedVersion, setSelectedVersion] = useState(latest.version);
  const [editingVersion, setEditingVersion] = useState<number | null>(
    importedDraft ? latest.version : null,
  );
  const selected =
    entry.revisions.find((revision) => revision.version === selectedVersion) ?? latest;
  const approved = entry.revisions.find((revision) => revision.version === entry.approvedVersion);
  const currentReview = currentProjectKnowledgeReview(entry);
  const reviewingApproved = selected.version === entry.approvedVersion;
  const revise = useMutation({
    mutationFn: (input: ProjectKnowledgeInput) =>
      projectKnowledgeApi.revise(entry.projectId, entry.id, {
        ...input,
        expectedVersion: editingVersion ?? latest.version,
      }),
    onSuccess: (updated) => {
      onChanged(updated);
      setSelectedVersion(updated.revisions.at(-1)!.version);
      setEditingVersion(null);
      onDraftHandled();
    },
  });
  const approve = useMutation({
    mutationFn: (reviewAfterDays: number | null) =>
      projectKnowledgeApi.approve(entry.projectId, entry.id, {
        version: selected.version,
        expectedLatestVersion: latest.version,
        expectedReviewCount: entry.reviews.length,
        reviewAfterDays,
      }),
    onSuccess: onChanged,
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: ["project-knowledge", entry.projectId] });
    },
  });
  const pending = revise.isPending || approve.isPending;
  const error = revise.error ?? approve.error;

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge>
          {approved
            ? t("knowledge.approvedVersion", { version: approved.version })
            : t("knowledge.awaitingReview")}
        </Badge>
        {entry.approvedVersion !== latest.version && (
          <Badge tone="warning">{t("knowledge.candidate", { version: latest.version })}</Badge>
        )}
        <Button
          variant="secondary"
          size="sm"
          disabled={pending || editingVersion !== null}
          onClick={() => {
            revise.reset();
            setEditingVersion(latest.version);
          }}
        >
          {t("knowledge.addVersion")}
        </Button>
      </div>
      <ProjectKnowledgeReviewDeadline review={currentReview} />
      {editingVersion !== null ? (
        <ProjectKnowledgeEditor
          initialInput={importedDraft ?? latest}
          pending={pending}
          onSave={(input) => revise.mutate(input)}
          onCancel={() => {
            revise.reset();
            setEditingVersion(null);
            onDraftHandled();
          }}
        />
      ) : (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("knowledge.versions")}>
            {entry.revisions.map((revision) => (
              <Button
                key={revision.version}
                size="sm"
                variant={selected.version === revision.version ? "primary" : "secondary"}
                disabled={pending}
                onClick={() => {
                  approve.reset();
                  setSelectedVersion(revision.version);
                }}
              >
                v{revision.version}
              </Button>
            ))}
          </div>
          <div
            className={cn(
              "grid gap-3",
              approved && approved.version !== selected.version && "md:grid-cols-2",
            )}
          >
            {approved && approved.version !== selected.version && (
              <KnowledgeRevision revision={approved} />
            )}
            <KnowledgeRevision revision={selected} />
          </div>
          <ProjectKnowledgeReviewForm
            key={`${selected.version}:${entry.reviews.length}`}
            label={
              reviewingApproved
                ? t("knowledge.completeReview")
                : selected.version === latest.version
                  ? t("knowledge.approve")
                  : t("knowledge.restoreVersion")
            }
            review={reviewingApproved ? currentReview : undefined}
            pending={pending}
            saving={approve.isPending}
            onReview={approve.mutate}
          />
          <ProjectKnowledgeReviewHistory reviews={entry.reviews} />
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error.message}
        </p>
      )}
    </div>
  );
}

export function ProjectKnowledge({ project, onClose }: { project: Project; onClose: () => void }) {
  const { t, i18n } = useTranslation("projects");
  const [view, setView] = useState<"documents" | "conflicts">("documents");
  const queryClient = useQueryClient();
  const queryKey = ["project-knowledge", project.id];
  const knowledge = useQuery({ queryKey, queryFn: () => projectKnowledgeApi.list(project.id) });
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [importedDraft, setImportedDraft] = useState<{
    entryId: string;
    input: ProjectKnowledgeInput;
  } | null>(null);
  const entries = knowledge.data ?? [];
  const selected = entries.find((entry) => entry.id === selectedId);
  const visible = entries.filter((entry) =>
    entry.revisions.some((revision) =>
      `${revision.title}\n${revision.source}\n${revision.content}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
    ),
  );
  function updateEntry(updated: ProjectKnowledgeEntry) {
    queryClient.setQueryData<ProjectKnowledgeEntry[]>(queryKey, (current = []) => [
      ...current.filter((entry) => entry.id !== updated.id),
      updated,
    ]);
    void queryClient.invalidateQueries({ queryKey });
    void queryClient.invalidateQueries({ queryKey: ["project-knowledge-conflicts", project.id] });
  }
  const create = useMutation({
    mutationFn: (input: ProjectKnowledgeInput) => projectKnowledgeApi.create(project.id, input),
    onSuccess: (entry) => {
      updateEntry(entry);
      setSelectedId(entry.id);
      setCreating(false);
    },
  });
  const sourceConflict = ProjectKnowledgeSourceConflict.safeParse(
    create.error instanceof ApiError && create.error.status === 409
      ? create.error.details
      : undefined,
  );

  return (
    <Dialog
      open
      title={t("knowledge.title", { project: project.name })}
      closeLabel={t("common.close")}
      lang={i18n.resolvedLanguage}
      className="w-[min(960px,92vw)]"
      onOpenChange={(open) => !open && onClose()}
    >
      <Segmented
        label={t("knowledge.views")}
        className="mb-4"
        value={view}
        options={[
          { value: "documents", label: t("knowledge.documents") },
          { value: "conflicts", label: t("knowledgeConflict.title") },
        ]}
        onChange={setView}
      />
      {view === "conflicts" && (
        <ProjectKnowledgeConflicts projectId={project.id} entries={entries} />
      )}
      <div className="space-y-4" hidden={view !== "documents"}>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label={t("knowledge.search")}
            placeholder={t("knowledge.searchPlaceholder")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="flex-1"
          />
          <Button
            onClick={() => {
              create.reset();
              setCreating(true);
            }}
            disabled={creating}
          >
            <Plus className="size-4" />
            {t("knowledge.addDocument")}
          </Button>
        </div>
        {knowledge.isLoading && <Spinner />}
        {knowledge.error && (
          <div role="alert" className="flex items-center gap-2 text-sm text-danger">
            {knowledge.error.message}
            <Button size="sm" variant="secondary" onClick={() => void knowledge.refetch()}>
              {t("knowledge.retry")}
            </Button>
          </div>
        )}
        {creating ? (
          <ProjectKnowledgeEditor
            pending={create.isPending || (sourceConflict.success && knowledge.isFetching)}
            onSave={(input) => create.mutate(input)}
            onCancel={() => setCreating(false)}
            onInputChange={create.error ? create.reset : undefined}
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <div className="max-h-[60vh] space-y-1 overflow-auto">
              {visible.map((entry) => (
                <button
                  type="button"
                  key={entry.id}
                  onClick={() => setSelectedId(entry.id)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-lg p-2 text-left text-sm hover:bg-surface-2",
                    selectedId === entry.id && "bg-surface-2 font-medium",
                  )}
                >
                  <BookOpen className="size-4 shrink-0 text-muted" />
                  <span className="min-w-0 flex-1 truncate">{entry.revisions.at(-1)?.title}</span>
                  <Badge>
                    {entry.approvedVersion === entry.revisions.at(-1)?.version
                      ? t("knowledge.approved")
                      : t("knowledge.awaitingReview")}
                  </Badge>
                </button>
              ))}
              {!knowledge.isLoading && !knowledge.error && !visible.length && (
                <p className="p-2 text-sm text-muted">
                  {entries.length ? t("knowledge.noMatches") : t("knowledge.empty")}
                </p>
              )}
            </div>
            {selected && visible.some((entry) => entry.id === selected.id) ? (
              <KnowledgeEntryDetail
                key={selected.id}
                entry={selected}
                onChanged={updateEntry}
                importedDraft={
                  importedDraft?.entryId === selected.id ? importedDraft.input : undefined
                }
                onDraftHandled={() =>
                  setImportedDraft((draft) => (draft?.entryId === selected.id ? null : draft))
                }
              />
            ) : (
              <p className="text-sm text-muted">{t("knowledge.chooseDocument")}</p>
            )}
          </div>
        )}
        {creating && create.error && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-sm text-danger">
              {create.error.message}
            </p>
            {sourceConflict.success && create.variables && (
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  const input = create.variables;
                  if (!input) return;
                  const entryId = sourceConflict.data.entryId;
                  const refreshed = await knowledge.refetch();
                  if (refreshed.isError || !refreshed.data?.some((entry) => entry.id === entryId))
                    return;
                  setSearch("");
                  setSelectedId(entryId);
                  setImportedDraft({ entryId, input });
                  setCreating(false);
                }}
                disabled={knowledge.isFetching || create.isPending}
              >
                {t("knowledge.addVersionToExisting")}
              </Button>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
