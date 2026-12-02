import { useIsMutating, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Sparkles } from "lucide-react";
import { useState } from "react";
import type { EvolutionEvidence } from "@agentdesk/shared";
import { Button, Card, Field, Input, Textarea } from "@agentdesk/ui";
import { api } from "../../../lib/api";
import { EvidencePicker } from "./EvidencePicker";
import { evolutionActionKey } from "./evolution-action-key";

export function EvidenceCandidates({
  evidence,
  onSaved,
}: {
  evidence: EvolutionEvidence[];
  onSaved: () => void;
}) {
  const { t } = useTranslation("settings");
  const [selected, setSelected] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [runId, setRunId] = useState("");
  const [note, setNote] = useState("");
  const busy = useIsMutating({ mutationKey: evolutionActionKey }) > 0;
  const generate = useMutation({
    mutationKey: evolutionActionKey,
    mutationFn: () => api.generateEvolutionProposal(selected),
    onSuccess: () => {
      setSelected([]);
      setConsent(false);
      onSaved();
    },
  });
  const feedback = useMutation({
    mutationKey: evolutionActionKey,
    mutationFn: () => api.evolutionFeedback(runId.trim(), "unhelpful", note.trim()),
    onSuccess: () => {
      setFeedbackOpen(false);
      setRunId("");
      setNote("");
      onSaved();
    },
  });
  return (
    <Card className="p-5">
      <details>
        <summary className="cursor-pointer text-[13px] font-medium">
          {t("evolution.evidence.generateTitle")}{" "}
          <span className="ml-2 text-xs font-normal text-subtle">
            {t("evolution.evidence.available", { count: evidence.length })}
          </span>
        </summary>
        <div className="mt-4 grid gap-4">
          <p className="text-xs leading-6 text-muted">{t("evolution.evidence.description")}</p>
          {evidence.length > 0 ? (
            <EvidencePicker evidence={evidence} selected={selected} onChange={setSelected} />
          ) : (
            <p className="text-xs text-subtle">{t("evolution.evidence.empty")}</p>
          )}
          <label className="flex items-start gap-2 text-xs leading-6 text-muted">
            <input
              type="checkbox"
              className="mt-1 accent-brand"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
            />
            {t("evolution.evidence.consent")}
          </label>
          <div>
            <Button
              variant="primary"
              loading={generate.isPending}
              disabled={busy || !consent || selected.length === 0}
              onClick={() => generate.mutate()}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {t("evolution.evidence.generate")}
            </Button>
          </div>
          {generate.isError ? (
            <p role="alert" className="text-xs text-danger">
              {generate.error.message}
            </p>
          ) : null}
        </div>
      </details>
      <div className="mt-4 border-t border-border/60 pt-3">
        <Button size="sm" variant="ghost" onClick={() => setFeedbackOpen(!feedbackOpen)}>
          {t("evolution.evidence.feedback")}
        </Button>
        {feedbackOpen ? (
          <div className="mt-3 grid gap-3">
            <Field label={t("evolution.evidence.runId")}>
              <Input
                aria-label={t("evolution.evidence.feedbackRunId")}
                value={runId}
                maxLength={128}
                onChange={(event) => setRunId(event.target.value)}
                placeholder={t("evolution.evidence.runIdHint")}
              />
            </Field>
            <Field
              label={t("evolution.evidence.feedbackTitle")}
              hint={t("evolution.evidence.feedbackHint")}
            >
              <Textarea
                aria-label={t("evolution.evidence.feedbackNote")}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                maxLength={1000}
                rows={2}
              />
            </Field>
            <div>
              <Button
                size="sm"
                disabled={busy || !runId.trim()}
                loading={feedback.isPending}
                onClick={() => feedback.mutate()}
              >
                {t("evolution.evidence.submitFeedback")}
              </Button>
            </div>
            {feedback.isError ? (
              <p role="alert" className="text-xs text-danger">
                {feedback.error.message}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </Card>
  );
}
