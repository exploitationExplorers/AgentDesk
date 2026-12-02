import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { CheckCircle2, FlaskConical, Plus, Sparkles } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, EmptyState, Spinner } from "@agentdesk/ui";
import { api } from "../../../lib/api";
import { EvaluationCard } from "./EvaluationCard";
import { EvidenceCandidates } from "./EvidenceCandidates";
import { ProposalCard } from "./ProposalCard";
import { ProposalComposer } from "./ProposalComposer";
import { VersionHistory } from "./VersionHistory";
import { VersionInstructions } from "./VersionInstructions";
import { formatEvolutionDate } from "./evolution-date";

export function EvolutionTab() {
  const { t, i18n } = useTranslation("settings");
  const client = useQueryClient();
  const overview = useQuery({ queryKey: ["evolution"], queryFn: api.evolution });
  const [section, setSection] = useState<"proposals" | "evaluations" | "versions">("proposals");
  const [creating, setCreating] = useState(false);
  const data = overview.data;
  const refresh = () => client.invalidateQueries({ queryKey: ["evolution"] });

  return (
    <div className="grid min-w-0 max-w-5xl gap-5">
      <Card className="p-5">
        <div className="flex items-start gap-3">
          <FlaskConical className="mt-0.5 h-5 w-5 shrink-0 text-brand" />
          <div>
            <h3 className="text-sm font-semibold">{t("evolution.intro.title")}</h3>
            <p className="mt-2 text-xs leading-7 text-muted">{t("evolution.intro.description")}</p>
          </div>
        </div>
        <p className="mt-3 rounded-xl bg-surface-2 px-3 py-2 text-xs leading-6 text-subtle">
          {t("evolution.intro.scope")}
        </p>
      </Card>
      {overview.isPending ? (
        <div className="flex items-center gap-2 py-8 text-xs text-muted">
          <Spinner />
          {t("evolution.loading")}
        </div>
      ) : null}
      {overview.isError ? (
        <Card className="p-4">
          <p role="alert" className="text-xs text-danger">
            {t("evolution.loadError", { detail: overview.error.message })}
          </p>
          <Button className="mt-3" size="sm" onClick={() => void overview.refetch()}>
            {t("evolution.retry")}
          </Button>
        </Card>
      ) : null}
      {data ? (
        <>
          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[11px] text-subtle">{t("evolution.currentVersion")}</p>
                <h3 className="mt-1 text-sm font-semibold">{data.activeVersion.title}</h3>
              </div>
              <Badge tone="success">
                <CheckCircle2 className="h-3 w-3" />
                {t("evolution.active")}
              </Badge>
            </div>
            <p className="mt-2 break-all font-mono text-[10px] text-subtle">
              {data.activeVersion.id} ·{" "}
              {formatEvolutionDate(data.activeVersion.createdAt, i18n.resolvedLanguage)}
            </p>
            <details className="mt-3">
              <summary className="cursor-pointer text-xs text-brand">
                {t("evolution.currentInstructions")}
              </summary>
              <div className="mt-2 rounded-xl border border-border bg-surface-2 p-3">
                <VersionInstructions text={data.activeVersion.instructions} />
              </div>
            </details>
          </Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-label={t("evolution.sections.title")}
            >
              {(
                [
                  [
                    "proposals",
                    t("evolution.sections.proposals", { count: data.proposals.length }),
                  ],
                  [
                    "evaluations",
                    t("evolution.sections.evaluations", { count: data.evaluations.length }),
                  ],
                  ["versions", t("evolution.sections.versions", { count: data.versions.length })],
                ] as const
              ).map(([value, label]) => (
                <Button
                  key={value}
                  size="sm"
                  variant={section === value ? "primary" : "ghost"}
                  aria-pressed={section === value}
                  onClick={() => setSection(value)}
                >
                  {label}
                </Button>
              ))}
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setCreating(!creating);
                setSection("proposals");
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              {t("evolution.createProposal")}
            </Button>
          </div>
          {section === "proposals" ? (
            <>
              {creating ? (
                <ProposalComposer
                  evidence={data.evidence}
                  onSaved={() => {
                    setCreating(false);
                    void refresh();
                  }}
                  onCancel={() => setCreating(false)}
                />
              ) : null}
              <EvidenceCandidates evidence={data.evidence} onSaved={() => void refresh()} />
              {data.proposals.length === 0 ? (
                <EmptyState
                  icon={<Sparkles className="h-6 w-6" />}
                  title={t("evolution.empty.proposals")}
                  description={t("evolution.empty.proposalsDescription")}
                />
              ) : (
                data.proposals.map((proposal) => (
                  <ProposalCard
                    key={proposal.id}
                    proposal={proposal}
                    activeVersion={data.activeVersion}
                    evaluations={data.evaluations.filter((run) => run.candidate.id === proposal.id)}
                    onChanged={() => void refresh()}
                  />
                ))
              )}
            </>
          ) : null}
          {section === "evaluations" ? (
            data.evaluations.length === 0 ? (
              <EmptyState
                icon={<FlaskConical className="h-6 w-6" />}
                title={t("evolution.empty.evaluations")}
                description={t("evolution.empty.evaluationsDescription")}
              />
            ) : (
              data.evaluations.map((run) => <EvaluationCard key={run.id} run={run} />)
            )
          ) : null}
          {section === "versions" ? (
            <VersionHistory
              versions={data.versions}
              active={data.activeVersion}
              onChanged={() => void refresh()}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}
