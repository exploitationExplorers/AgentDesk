import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Upload } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AiCommitPreview, Project } from "@agentdesk/shared";
import { Badge, Button, Dialog, Field, Spinner, Textarea } from "@agentdesk/ui";
import { api } from "../../../lib/api";
import { toast } from "../../../lib/toast";

export function AiCommitDialog({
  project,
  open,
  onOpenChange,
}: {
  project: Project;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation("projects");
  const commitMessageId = useId();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState("");
  const [stageAll, setStageAll] = useState(true);
  const [push, setPush] = useState(true);
  const [preview, setPreview] = useState<AiCommitPreview | null>(null);

  const load = useMutation({
    mutationFn: () => api.aiCommitPreview(project.id),
    onSuccess: (data) => {
      setPreview(data);
      setMessage(data.suggestedMessage);
      setStageAll(data.willStageAll || !data.hasStaged);
    },
  });

  const commit = useMutation({
    mutationFn: () =>
      api.aiCommit(project.id, {
        message: message.trim(),
        stageAll,
        push,
      }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      void queryClient.invalidateQueries({ queryKey: ["project-commits", project.id] });
      const details: string[] = [];
      if (result.commitHash) details.push(result.commitHash.slice(0, 7));
      if (result.pushed) details.push(t("commit.pushed"));
      toast(
        result.commitHash
          ? t("commit.commitSuccess")
          : result.pushed
            ? t("commit.pushSuccess")
            : t("commit.complete"),
        {
          description: [project.name, ...details].join(" · "),
          tone: "success",
        },
      );
      onOpenChange(false);
    },
  });
  const committing = commit.isPending;

  useEffect(() => {
    if (!open) {
      setPreview(null);
      setMessage("");
      load.reset();
      commit.reset();
      return;
    }
    load.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Refresh the preview only when the dialog opens.
  }, [open, project.id]);

  const needsCommit = Boolean(preview && (preview.hasStaged || preview.hasUnstaged));
  const canSubmit =
    Boolean(preview) &&
    !load.isPending &&
    (needsCommit ? message.trim().length > 0 : (preview?.ahead ?? 0) > 0);

  return (
    <Dialog
      open={open}
      closeLabel={t("common.close")}
      lang={i18n.resolvedLanguage}
      onOpenChange={onOpenChange}
      title={t("commit.title", { name: project.name })}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("commit.cancel")}
          </Button>
          <Button
            variant="primary"
            loading={committing}
            disabled={!canSubmit || committing}
            onClick={() => commit.mutate()}
          >
            <Upload className="h-3.5 w-3.5" />
            {committing
              ? t("commit.committing")
              : needsCommit
                ? push
                  ? t("commit.commitPush")
                  : t("commit.commitOnly")
                : t("commit.pushOnly")}
          </Button>
        </>
      }
    >
      {load.isPending ? (
        <div className="flex items-center gap-2 py-8 text-[13px] text-muted">
          <Spinner />
          {t("commit.previewLoading")}
        </div>
      ) : load.error ? (
        <p className="text-[13px] text-danger">{load.error.message}</p>
      ) : preview ? (
        <div className="grid gap-4">
          <CommitChangeSummary preview={preview} />

          {needsCommit ? (
            <Field
              label={t("commit.message")}
              htmlFor={commitMessageId}
              hint={preview.willStageAll ? t("commit.stageEmpty") : t("commit.generated")}
            >
              <Textarea
                id={commitMessageId}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                rows={3}
                className="font-mono text-[12.5px]"
                autoFocus
              />
            </Field>
          ) : (
            <p className="text-[13px] text-muted">
              {t("commit.pushExisting", { count: preview.ahead })}
            </p>
          )}

          <div className="flex flex-wrap gap-4 text-[12.5px] text-muted">
            {preview.willStageAll || preview.hasUnstaged ? (
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={stageAll}
                  onChange={(event) => setStageAll(event.target.checked)}
                  disabled={!preview.hasUnstaged}
                />
                {t("commit.stageAll")}
              </label>
            ) : null}
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={push}
                onChange={(event) => setPush(event.target.checked)}
              />
              {t("commit.pushAfter")}
            </label>
          </div>

          <CommitDiff preview={preview} />
          {committing ? (
            <p className="flex items-center gap-2 text-[12.5px] text-muted">
              <Spinner className="h-3.5 w-3.5" />
              {t("commit.running")}
            </p>
          ) : null}
          {commit.error ? (
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-danger/30 bg-danger/5 p-2.5 text-[11.5px] text-danger">
              {commit.error.message}
            </pre>
          ) : null}
          {commit.data ? (
            <p className="text-[12.5px] text-success">
              {commit.data.commitHash
                ? t("commit.committed", { hash: commit.data.commitHash })
                : t("commit.noCommit")}
              {commit.data.pushed ? t("commit.pushedSuffix") : ""}
            </p>
          ) : null}
        </div>
      ) : null}
    </Dialog>
  );
}

function CommitChangeSummary({ preview }: { preview: AiCommitPreview }) {
  const { t } = useTranslation("projects");
  return (
    <div className="flex flex-wrap items-center gap-2 text-[12px]">
      {preview.branch ? <Badge>{preview.branch}</Badge> : null}
      {preview.stagedFiles.length ? (
        <Badge tone="brand">{t("commit.staged", { count: preview.stagedFiles.length })}</Badge>
      ) : null}
      {preview.unstagedFiles.length ? (
        <Badge tone="warning">
          {t("commit.unstaged", { count: preview.unstagedFiles.length })}
        </Badge>
      ) : null}
      {preview.ahead ? (
        <Badge tone="info">{t("commit.ahead", { count: preview.ahead })}</Badge>
      ) : null}
    </div>
  );
}

function CommitDiff({ preview }: { preview: AiCommitPreview }) {
  const { t } = useTranslation("projects");
  return (
    <>
      {preview.status ? (
        <pre className="max-h-28 overflow-auto rounded-lg bg-surface-2 p-2.5 font-mono text-[11px] text-muted">
          {preview.status}
        </pre>
      ) : null}
      {preview.diffPreview ? (
        <details>
          <summary className="cursor-pointer text-[12px] text-subtle">{t("commit.diff")}</summary>
          <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-surface-2 p-2.5 font-mono text-[10.5px] text-muted">
            {preview.diffPreview}
          </pre>
        </details>
      ) : null}
    </>
  );
}
