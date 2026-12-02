import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ProjectKnowledgeConflictInput, ProjectKnowledgeEntry } from "@agentdesk/shared";
import { Button, Input, Label, Select, Textarea } from "@agentdesk/ui";

function getApprovedSources(entries: readonly ProjectKnowledgeEntry[]) {
  return entries.flatMap((entry) => {
    const revision = entry.revisions.find(({ version }) => version === entry.approvedVersion);
    return revision ? [{ ...revision, entryId: entry.id }] : [];
  });
}

function ConflictSourceFields({
  label,
  sources,
}: {
  label: string;
  sources: ReturnType<typeof getApprovedSources>;
}) {
  const { t } = useTranslation("projects");
  const titleId = useId();
  const excerptId = useId();
  const [entryId, setEntryId] = useState("");
  const selected = sources.find((source) => source.entryId === entryId);
  return (
    <fieldset className="min-w-0 space-y-2 rounded-lg border border-border p-3">
      <legend className="px-1 text-sm font-medium">{label}</legend>
      <Label htmlFor={titleId}>{t("knowledgeConflict.version", { label })}</Label>
      <Select
        id={titleId}
        name="entryId"
        required
        value={entryId}
        onChange={(event) => setEntryId(event.target.value)}
      >
        <option value="">{t("knowledgeConflict.chooseSource")}</option>
        {sources.map((source) => (
          <option key={source.entryId} value={source.entryId}>
            {source.title} · v{source.version}
          </option>
        ))}
      </Select>
      {selected && (
        <details className="text-xs text-muted">
          <summary className="cursor-pointer break-all">
            {t("knowledgeConflict.viewSource", { source: selected.source })}
          </summary>
          <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words font-sans">
            {selected.content}
          </pre>
        </details>
      )}
      <Label htmlFor={excerptId}>{t("knowledgeConflict.excerpt", { label })}</Label>
      <Textarea
        key={entryId}
        id={excerptId}
        name="excerpt"
        required
        maxLength={500}
        placeholder={t("knowledgeConflict.excerptPlaceholder")}
      />
    </fieldset>
  );
}

export function ProjectKnowledgeConflictForm({
  entries,
  pending,
  onReport,
  onCancel,
}: {
  entries: readonly ProjectKnowledgeEntry[];
  pending: boolean;
  onReport: (input: ProjectKnowledgeConflictInput) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation("projects");
  const topicId = useId();
  // Keep the evidence versions fixed while a report is being drafted.
  const [sources] = useState(() => getApprovedSources(entries));
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        const [firstId, secondId] = formData.getAll("entryId");
        const [firstExcerpt, secondExcerpt] = formData.getAll("excerpt");
        const first = sources.find((source) => source.entryId === firstId);
        const second = sources.find((source) => source.entryId === secondId);
        if (!first || !second) return;
        onReport({
          topic: String(formData.get("topic") ?? ""),
          evidence: [
            { entryId: first.entryId, version: first.version, excerpt: String(firstExcerpt ?? "") },
            {
              entryId: second.entryId,
              version: second.version,
              excerpt: String(secondExcerpt ?? ""),
            },
          ],
        });
      }}
    >
      <fieldset className="space-y-3" disabled={pending}>
        <div>
          <Label htmlFor={topicId}>{t("knowledgeConflict.topic")}</Label>
          <Input
            id={topicId}
            name="topic"
            required
            maxLength={140}
            placeholder={t("knowledgeConflict.topicPlaceholder")}
          />
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <ConflictSourceFields label={t("knowledgeConflict.sourceA")} sources={sources} />
          <ConflictSourceFields label={t("knowledgeConflict.sourceB")} sources={sources} />
        </div>
        <div className="flex gap-2">
          <Button type="submit" loading={pending}>
            {t("knowledgeConflict.save")}
          </Button>
          <Button type="button" variant="secondary" onClick={onCancel}>
            {t("knowledgeConflict.cancel")}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
