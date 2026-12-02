import { useIsMutating, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import type { EvolutionEvidence } from "@agentdesk/shared";
import { Button, Card, Field, Input, Textarea } from "@agentdesk/ui";
import { api } from "../../../lib/api";
import { EvidencePicker } from "./EvidencePicker";
import { evolutionActionKey } from "./evolution-action-key";

export function ProposalComposer({
  evidence,
  onSaved,
  onCancel,
}: {
  evidence: EvolutionEvidence[];
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation("settings");
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [evidenceIds, setEvidenceIds] = useState<string[]>([]);
  const busy = useIsMutating({ mutationKey: evolutionActionKey }) > 0;
  const create = useMutation({
    mutationKey: evolutionActionKey,
    mutationFn: () =>
      api.createEvolutionProposal({
        title: title.trim(),
        instructions: instructions.trim(),
        evidenceRunIds: evidenceIds,
      }),
    onSuccess: onSaved,
  });
  return (
    <Card className="grid gap-4 p-5">
      <h3 className="text-sm font-semibold">{t("evolution.composer.title")}</h3>
      <Field label={t("evolution.composer.titleField")}>
        <Input
          aria-label={t("evolution.composer.titleLabel")}
          value={title}
          maxLength={120}
          onChange={(event) => setTitle(event.target.value)}
          placeholder={t("evolution.composer.titleExample")}
        />
      </Field>
      <Field label={t("evolution.composer.guidance")} hint={t("evolution.composer.guidanceHint")}>
        <Textarea
          aria-label={t("evolution.composer.guidance")}
          value={instructions}
          maxLength={4000}
          onChange={(event) => setInstructions(event.target.value)}
          rows={5}
          placeholder={t("evolution.composer.guidanceExample")}
        />
      </Field>
      {evidence.length > 0 ? (
        <EvidencePicker evidence={evidence} selected={evidenceIds} onChange={setEvidenceIds} />
      ) : null}
      <div className="flex gap-2">
        <Button
          variant="primary"
          loading={create.isPending}
          disabled={busy || !title.trim() || instructions.trim().length < 4}
          onClick={() => create.mutate()}
        >
          {t("evolution.composer.save")}
        </Button>
        <Button variant="ghost" disabled={create.isPending} onClick={onCancel}>
          {t("evolution.cancel")}
        </Button>
      </div>
      {create.isError ? (
        <p role="alert" className="text-xs text-danger">
          {create.error.message}
        </p>
      ) : null}
    </Card>
  );
}
