import { useRef, useState } from "react";
import { Button, cn } from "@agentdesk/ui";
import { AlertTriangle, FileJson, GitBranch } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  TeamProjectTemplate,
  TeamProjectTemplateFileLimit,
  type TeamSession,
} from "@agentdesk/shared";

export type TeamProjectTemplatePreview =
  | { status: "empty" | "reading" | "invalid" }
  | { status: "ready"; template: TeamProjectTemplate; fileName: string };

function normalizeRepo(value: string) {
  return value
    .trim()
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "")
    .toLowerCase();
}

type TeamProjectTemplatePickerProps = {
  preview: TeamProjectTemplatePreview;
  onPreviewChange: (preview: TeamProjectTemplatePreview) => void;
  existingSessions?: TeamSession[];
  onOpenExisting?: (session: TeamSession) => void;
};

export function TeamProjectTemplatePicker({
  preview,
  onPreviewChange,
  existingSessions = [],
  onOpenExisting,
}: TeamProjectTemplatePickerProps) {
  const { t } = useTranslation("team", { keyPrefix: "projectForm.template" });
  const fileInput = useRef<HTMLInputElement>(null);
  const selectedFile = useRef<File | undefined>(undefined);
  const [dragging, setDragging] = useState(false);
  const ready = preview.status === "ready";
  const matchingSession = ready
    ? existingSessions.find(
        (item) =>
          Boolean(item.room.repository) &&
          normalizeRepo(item.room.repository!) === normalizeRepo(preview.template.repository),
      )
    : undefined;

  async function readTemplate(file: File) {
    selectedFile.current = file;
    if (file.size > TeamProjectTemplateFileLimit) {
      onPreviewChange({ status: "invalid" });
      return;
    }
    onPreviewChange({ status: "reading" });
    try {
      const json: unknown = JSON.parse(await file.text());
      const parsed = TeamProjectTemplate.safeParse(json);
      if (selectedFile.current !== file) return;
      onPreviewChange(
        parsed.success
          ? { status: "ready", template: parsed.data, fileName: file.name }
          : { status: "invalid" },
      );
    } catch {
      if (selectedFile.current === file) onPreviewChange({ status: "invalid" });
    }
  }

  return (
    <div className="grid min-w-0 gap-3">
      <div
        className={cn(
          "flex rounded-xl border border-dashed border-border-strong bg-surface-2/50 p-4 transition-colors",
          ready ? "items-center gap-2" : "flex-col items-center gap-2 text-center",
          dragging && "border-brand bg-brand/10",
        )}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(event) => {
          if (
            event.relatedTarget instanceof Node &&
            event.currentTarget.contains(event.relatedTarget)
          )
            return;
          setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setDragging(false);
          const file = event.dataTransfer.files[0];
          if (file) void readTemplate(file);
        }}
      >
        <FileJson aria-hidden="true" className="size-5 shrink-0 text-brand" />
        {ready ? (
          <span className="min-w-0 flex-1 wrap-anywhere text-sm font-medium">
            {preview.fileName}
          </span>
        ) : (
          <div>
            <p className="text-sm font-medium">{t("drop")}</p>
            <p className="text-xs text-muted">{t("fileLimit")}</p>
          </div>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => fileInput.current?.click()}
        >
          {ready ? t("replaceFile") : t("selectFile")}
        </Button>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          aria-label={t("selectFile")}
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void readTemplate(file);
          }}
        />
      </div>
      {preview.status === "reading" && (
        <p role="status" className="text-sm text-muted">
          {t("reading")}
        </p>
      )}
      {preview.status === "invalid" && (
        <p role="alert" className="text-sm text-danger">
          {t("invalid")}
        </p>
      )}
      {ready && (
        <div className="grid min-w-0 gap-2 rounded-xl border border-border bg-surface p-3">
          <h4 className="wrap-anywhere text-sm font-semibold">{preview.template.name}</h4>
          <p className="max-h-24 overflow-auto wrap-anywhere whitespace-pre-wrap text-sm text-muted">
            {preview.template.goal}
          </p>
          <ul className="grid max-h-40 gap-1.5 overflow-auto">
            {[
              { name: t("primaryRepository"), repository: preview.template.repository },
              ...(preview.template.additionalRepositories ?? []),
            ].map(({ name, repository }) => (
              <li
                key={repository}
                className="flex items-start gap-2 rounded-lg border border-border p-2 text-xs"
              >
                <GitBranch aria-hidden="true" className="size-4 shrink-0 text-brand" />
                <div className="min-w-0 wrap-anywhere">
                  <p className="font-medium">{name}</p>
                  <p className="text-muted">{repository}</p>
                </div>
              </li>
            ))}
          </ul>
          <p className="rounded-lg bg-surface-2 px-2.5 py-2 text-xs text-muted">
            {t("migrationScope")}
          </p>
          {matchingSession && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/35 bg-amber-400/10 px-3 py-2 text-xs text-amber-200"
            >
              <span className="flex items-center gap-2">
                <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
                {t("duplicateFound", { name: matchingSession.room.name })}
              </span>
              {onOpenExisting && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onOpenExisting(matchingSession)}
                >
                  {t("openExisting")}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
