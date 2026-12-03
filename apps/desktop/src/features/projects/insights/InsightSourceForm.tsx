import { Sparkles } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { ProjectInsightInput } from "@agentdesk/shared";
import { Button, Field, Input, Textarea } from "@agentdesk/ui";

export const emptyInsightDraft = { title: "", sourceUrl: "", sourceText: "" };
export type InsightDraft = typeof emptyInsightDraft;

export function InsightSourceForm({
  projectId,
  draft,
  pending,
  error,
  onDraftChange,
  onSubmit,
}: {
  projectId: string;
  draft: InsightDraft;
  pending: boolean;
  error: Error | null;
  onDraftChange: (draft: InsightDraft) => void;
  onSubmit: (input: ProjectInsightInput) => void;
}) {
  const { t } = useTranslation("projects");
  const fieldId = useId();
  const { title, sourceUrl, sourceText } = draft;
  const trimmedSourceText = sourceText.trim();
  const canSubmit =
    Boolean(projectId) &&
    (trimmedSourceText ? trimmedSourceText.length >= 30 : Boolean(sourceUrl.trim()));
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSubmit || pending) return;
        onSubmit({
          projectId,
          title: title.trim() || t("insights.defaultName"),
          sourceUrl: sourceUrl.trim() || undefined,
          sourceText: sourceText.trim() || undefined,
        });
      }}
    >
      <Field label={t("insights.analysisName")} htmlFor={`${fieldId}-analysisName`}>
        <Input
          id={`${fieldId}-analysisName`}
          placeholder={t("insights.namePlaceholder")}
          value={title}
          maxLength={200}
          disabled={pending}
          onChange={(event) => onDraftChange({ ...draft, title: event.target.value })}
        />
      </Field>
      <Field
        label={t("insights.sourceUrl")}
        htmlFor={`${fieldId}-sourceUrl`}
        hint={t("insights.linkHint")}
      >
        <Input
          id={`${fieldId}-sourceUrl`}
          type="url"
          placeholder="https://…"
          value={sourceUrl}
          maxLength={4096}
          disabled={pending}
          onChange={(event) => onDraftChange({ ...draft, sourceUrl: event.target.value })}
        />
      </Field>
      <Field
        label={t("insights.sourceText")}
        htmlFor={`${fieldId}-sourceText`}
        hint={t("insights.textHint")}
      >
        <Textarea
          id={`${fieldId}-sourceText`}
          value={sourceText}
          maxLength={60000}
          rows={9}
          disabled={pending}
          onChange={(event) => onDraftChange({ ...draft, sourceText: event.target.value })}
          placeholder={t("insights.textPlaceholder")}
        />
      </Field>
      {error && (
        <p role="alert" className="text-xs leading-5 text-danger">
          {t("insights.startError", { message: error.message })}
        </p>
      )}
      <p className="text-xs leading-5 text-subtle">{t("insights.scope")}</p>
      <div>
        <Button type="submit" loading={pending} disabled={!canSubmit}>
          <Sparkles className="h-3.5 w-3.5" />
          {t("insights.start")}
        </Button>
      </div>
    </form>
  );
}
