import { useId, useState } from "react";
import { Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ProjectKnowledgeInput } from "@agentdesk/shared";
import { Button, Field, Input, Textarea } from "@agentdesk/ui";

const emptyInput: ProjectKnowledgeInput = { title: "", source: "", content: "" };
type ImportError = "unsupportedFile" | "fileTooLarge" | "invalidDocument" | "importFailed";

export function ProjectKnowledgeEditor({
  initialInput = emptyInput,
  pending,
  onSave,
  onCancel,
  onInputChange,
}: {
  initialInput?: ProjectKnowledgeInput;
  pending: boolean;
  onSave: (input: ProjectKnowledgeInput) => void;
  onCancel: () => void;
  onInputChange?: () => void;
}) {
  const { t } = useTranslation("projects");
  const fieldId = useId();
  const [input, setInput] = useState(initialInput);
  const [importError, setImportError] = useState<ImportError | null>(null);
  const [importing, setImporting] = useState(false);
  const validated = ProjectKnowledgeInput.safeParse(input);

  function updateInput(patch: Partial<ProjectKnowledgeInput>) {
    setInput((current) => ({ ...current, ...patch }));
    onInputChange?.();
  }

  async function importDocument(file: File) {
    setImportError(null);
    if (!/\.(md|markdown|txt)$/i.test(file.name)) {
      setImportError("unsupportedFile");
      return;
    }
    if (file.size > 240_000) {
      setImportError("fileTooLarge");
      return;
    }
    setImporting(true);
    try {
      const content = await file.text();
      const imported = {
        title: file.name.replace(/\.[^.]+$/, ""),
        source: file.name,
        content,
      };
      const parsed = ProjectKnowledgeInput.safeParse(imported);
      if (!parsed.success) {
        setImportError("invalidDocument");
        return;
      }
      updateInput(parsed.data);
    } catch {
      setImportError("importFailed");
    } finally {
      setImporting(false);
    }
  }

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (validated.success && !pending && !importing) onSave(validated.data);
      }}
    >
      <label className="flex cursor-pointer items-center gap-2 text-sm text-brand">
        <Upload className="size-4" /> {t("knowledgeEditor.import")}
        <input
          aria-label={t("knowledgeEditor.import")}
          type="file"
          accept=".md,.markdown,.txt"
          disabled={pending || importing}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void importDocument(file);
          }}
        />
      </label>
      {importError && (
        <p role="alert" className="text-sm text-danger">
          {t(`knowledgeEditor.errors.${importError}`)}
        </p>
      )}
      <Field label={t("knowledgeEditor.title")} htmlFor={`${fieldId}-title`}>
        <Input
          id={`${fieldId}-title`}
          value={input.title}
          maxLength={200}
          disabled={pending || importing}
          onChange={(event) => updateInput({ title: event.target.value })}
        />
      </Field>
      <Field label={t("knowledgeEditor.source")} htmlFor={`${fieldId}-source`}>
        <Input
          id={`${fieldId}-source`}
          value={input.source}
          maxLength={1000}
          disabled={pending || importing}
          onChange={(event) => updateInput({ source: event.target.value })}
        />
      </Field>
      <Field label={t("knowledgeEditor.content")} htmlFor={`${fieldId}-content`}>
        <Textarea
          id={`${fieldId}-content`}
          value={input.content}
          rows={12}
          maxLength={60_000}
          disabled={pending || importing}
          onChange={(event) => updateInput({ content: event.target.value })}
        />
      </Field>
      <div className="flex items-center justify-end gap-2">
        <Button
          type="button"
          variant="secondary"
          disabled={pending || importing}
          onClick={onCancel}
        >
          {t("knowledgeEditor.cancel")}
        </Button>
        <Button
          type="submit"
          disabled={!validated.success || pending || importing}
          loading={pending}
        >
          {t("knowledgeEditor.save")}
        </Button>
      </div>
    </form>
  );
}
