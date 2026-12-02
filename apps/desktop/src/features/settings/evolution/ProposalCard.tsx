import { useIsMutating, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import type {
  BehaviorVersion,
  EvaluationRun,
  EvolutionProposal,
  ModelSelection,
} from "@agentdesk/shared";
import { Badge, Button, Card } from "@agentdesk/ui";
import { api } from "../../../lib/api";
import { EvaluationCard } from "./EvaluationCard";
import { ProposalAgentEvaluation } from "./ProposalAgentEvaluation";
import { VersionInstructions } from "./VersionInstructions";
import { evolutionActionKey } from "./evolution-action-key";
import { formatEvolutionDate } from "./evolution-date";

type ProposalAction =
  | { type: "memory" | "reject" }
  | { type: "agent"; modelSelection: ModelSelection }
  | { type: "publish"; evaluationId: string };

export function ProposalCard({
  proposal,
  activeVersion,
  evaluations,
  onChanged,
}: {
  proposal: EvolutionProposal;
  activeVersion: BehaviorVersion;
  evaluations: EvaluationRun[];
  onChanged: () => void;
}) {
  const { t, i18n } = useTranslation("settings");
  const [review, setReview] = useState<"agent" | "publish" | null>(null);
  const busy = useIsMutating({ mutationKey: evolutionActionKey }) > 0;
  const evaluation = evaluations.find((run) => run.id === proposal.evaluationId) ?? evaluations[0];
  const currentBase = proposal.baseVersionId === activeVersion.id;
  const releaseReady =
    currentBase && evaluation?.eligibleForRelease && evaluation.baseline.id === activeVersion.id;
  const editable = proposal.status === "draft" || proposal.status === "evaluated";
  const action = useMutation({
    mutationKey: evolutionActionKey,
    mutationFn: async (action: ProposalAction) => {
      switch (action.type) {
        case "publish":
          await api.publishEvolutionProposal(proposal.id, action.evaluationId);
          return;
        case "reject":
          await api.rejectEvolutionProposal(proposal.id);
          return;
        case "agent":
          await api.evaluateEvolutionProposal(proposal.id, action.type, action.modelSelection);
          return;
        case "memory":
          await api.evaluateEvolutionProposal(proposal.id, action.type);
      }
    },
    onSuccess: () => {
      setReview(null);
      onChanged();
    },
  });
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words text-sm font-semibold">{proposal.title}</h3>
          <p className="mt-1 text-[11px] text-subtle">
            {formatEvolutionDate(proposal.createdAt, i18n.resolvedLanguage)} ·{" "}
            {t("evolution.proposal.evidenceCount", { count: proposal.evidenceRunIds.length })}
          </p>
        </div>
        <Badge
          tone={
            proposal.status === "published"
              ? "success"
              : proposal.status === "rejected"
                ? "neutral"
                : "brand"
          }
        >
          {t(`evolution.proposal.status.${proposal.status}`)}
        </Badge>
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <div className="rounded-xl border border-border bg-surface-2 p-3">
          <p className="mb-2 text-[11px] font-medium text-subtle">
            {t("evolution.proposal.currentGuidance")}
          </p>
          <VersionInstructions text={activeVersion.instructions} />
        </div>
        <div className="rounded-xl border border-brand/30 bg-brand/5 p-3">
          <p className="mb-2 text-[11px] font-medium text-brand">
            {t("evolution.proposal.proposedGuidance")}
          </p>
          <VersionInstructions text={proposal.instructions} />
        </div>
      </div>
      {!currentBase && editable ? (
        <p className="mt-3 text-xs leading-6 text-warning">{t("evolution.proposal.stale")}</p>
      ) : null}
      {editable ? (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !currentBase}
            loading={action.isPending && action.variables?.type === "memory"}
            onClick={() => action.mutate({ type: "memory" })}
          >
            {t("evolution.evaluation.memory")}
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={busy || !currentBase}
            loading={action.isPending && action.variables?.type === "agent"}
            onClick={() => {
              action.reset();
              setReview("agent");
            }}
          >
            {t("evolution.proposal.agentAction")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !releaseReady}
            onClick={() => {
              action.reset();
              setReview("publish");
            }}
          >
            {t("evolution.proposal.publishAction")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => action.mutate({ type: "reject" })}
          >
            {t("evolution.proposal.reject")}
          </Button>
        </div>
      ) : null}
      {action.isPending ? (
        <p role="status" className="mt-3 text-xs leading-6 text-muted">
          {action.variables?.type === "agent"
            ? t("evolution.proposal.evaluating")
            : t("evolution.proposal.working")}
        </p>
      ) : null}
      {review === "agent" ? (
        <ProposalAgentEvaluation
          busy={busy}
          pending={action.isPending}
          onEvaluate={(modelSelection) => action.mutate({ type: "agent", modelSelection })}
          onCancel={() => setReview(null)}
        />
      ) : null}
      {review === "publish" ? (
        <div className="mt-4 rounded-xl border border-brand/30 bg-brand/5 p-4">
          <h4 className="text-xs font-semibold">{t("evolution.proposal.publishTitle")}</h4>
          <p className="mt-2 text-xs leading-6 text-muted">
            {t("evolution.proposal.publishDescription")}
          </p>
          <div className="mt-3 flex gap-2">
            <Button
              size="sm"
              variant="primary"
              disabled={busy || !releaseReady}
              loading={action.isPending}
              onClick={() => {
                if (evaluation && releaseReady)
                  action.mutate({ type: "publish", evaluationId: evaluation.id });
              }}
            >
              {t("evolution.proposal.confirmPublish")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={action.isPending}
              onClick={() => setReview(null)}
            >
              {t("evolution.cancel")}
            </Button>
          </div>
        </div>
      ) : null}
      {action.isError ? (
        <p role="alert" className="mt-3 text-xs text-danger">
          {action.error.message}
        </p>
      ) : null}
      {evaluation ? (
        <div className="mt-4">
          <EvaluationCard run={evaluation} nested />
        </div>
      ) : (
        <p className="mt-3 text-xs text-subtle">{t("evolution.proposal.noEvaluation")}</p>
      )}
    </Card>
  );
}
