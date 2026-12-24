import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import {
  matchTeamSteps,
  PrimaryTeamRepositoryId,
  teamCan,
  TeamCommandResult,
  teamRepositories,
  type TeamDetail,
  type TeamOperationDraft,
} from "@agentdesk/shared";
import { http } from "../../lib/http";
import { isTeamHost, teamRequest, TeamHttpError } from "./team-api";
import { planDraftKey, readPlanDraft, savePlanDraft } from "./team-plan-draft";

interface ProposalProps {
  team: TeamDetail;
  token: string;
  sourceId: string;
  autoPlan?: { includeKnowledge: boolean };
  onPlanStarted: () => void;
  pinSource: () => void;
  openPlan: (id: string) => void;
  openOperations: (id: string, draft: TeamOperationDraft) => void;
}

export function TeamCommandProposal({
  team,
  token,
  sourceId,
  autoPlan,
  onPlanStarted,
  pinSource,
  openPlan,
  openOperations,
}: ProposalProps) {
  const { t } = useTranslation("team");
  const [includeKnowledge, setIncludeKnowledge] = useState(autoPlan?.includeKnowledge ?? false);
  const [draftError, setDraftError] = useState(false);
  const controller = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => controller.current?.abort(), []);
  const analysis = useMutation({
    mutationFn: async (useKnowledge: boolean) => {
      controller.current = new AbortController();
      const signal = controller.current.signal;
      const input = {
        sourceMessageId: sourceId,
        includeKnowledge: useKnowledge,
        allowIntegration: true,
      };
      const response = isTeamHost()
        ? await teamRequest<unknown>("/proposals", token, input, signal)
        : await http.post<unknown>("/team/proposals", { teamToken: token, input }, { signal });
      const result = TeamCommandResult.parse(response);
      if (
        result.sourceMessageId !== sourceId ||
        result.references.some((reference) => reference.projectId !== team.room.id)
      )
        throw new Error();
      return result;
    },
  });
  const { mutate: startAnalysis } = analysis;
  useEffect(() => {
    if (!autoPlan) return;
    // Only a confirmed share can start planning. Cancel the scheduled call on remount.
    const timer = window.setTimeout(() => {
      onPlanStarted();
      setIncludeKnowledge(autoPlan.includeKnowledge);
      startAnalysis(autoPlan.includeKnowledge);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [autoPlan, onPlanStarted, startAnalysis]);
  const proposal = analysis.data?.proposal;
  const steps = proposal?.kind === "development" ? proposal.steps : [];
  const repositories = teamRepositories(team.room);
  const bindings = steps.flatMap((step) =>
    repositories.filter((repo) => repo.id === step.repositoryId),
  );
  const workers =
    bindings.length === steps.length
      ? matchTeamSteps(
          bindings,
          team.members.filter((member) => teamCan(team.room, member, "runner")),
          team.tasks,
          Date.now(),
          (position) => ({ requiredTool: steps[position]?.requiredCheck }),
        )
      : undefined;
  function reviewPlan() {
    if (!workers || workers.size !== steps.length) return;
    const key = planDraftKey(team.room.id, team.me.id, sourceId);
    try {
      const draft = readPlanDraft(key, sourceId);
      if (draft.submitted || draft.assignments.length > 0) {
        setDraftError(true);
        return;
      }
      const assignments = steps.map((step, index) => {
        const member = workers.get(index)!;
        return {
          ...step,
          kind: step.kind ?? ("develop" as const),
          assigneeId: member.id,
          matchedExecutor: member.executor,
          assignedConnectionId: member.assignedConnectionId,
          dependsOn: [],
        };
      });
      savePlanDraft(key, { ...draft, assignments });
      openPlan(sourceId);
    } catch {
      setDraftError(true);
    }
  }
  const error =
    analysis.error instanceof TeamHttpError
      ? analysis.error.serverMessage
      : analysis.error?.message;
  return (
    <div className="space-y-3 rounded-xl border border-border bg-surface-2 p-3 text-sm [overflow-wrap:anywhere]">
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={includeKnowledge}
          disabled={!!autoPlan || analysis.isPending}
          onChange={(event) => {
            setIncludeKnowledge(event.currentTarget.checked);
            analysis.reset();
          }}
        />
        {t("command.includeKnowledge")}
      </label>
      <p className="text-xs text-muted">{t("command.disclosure")}</p>
      <button
        type="button"
        className="cc-primary"
        disabled={!!autoPlan || analysis.isPending}
        onClick={() => {
          setDraftError(false);
          pinSource();
          analysis.mutate(includeKnowledge);
        }}
      >
        <Sparkles size={15} />
        {analysis.isPending ? t("command.thinking") : t("command.analyze")}
      </button>
      {analysis.isPending && (
        <button
          type="button"
          className="cc-text-button"
          onClick={() => controller.current?.abort()}
        >
          {t("command.cancel")}
        </button>
      )}
      {analysis.isError && !controller.current?.signal.aborted && (
        <p role="alert">
          {error === "TEAM_PLANNER_UNAVAILABLE" ? t("command.unavailable") : t("command.failure")}
        </p>
      )}
      {analysis.data?.references.map((reference) => (
        <p key={reference.entryId} className="text-xs text-muted">
          {reference.title} · {t("knowledge.version", { version: reference.version })}
        </p>
      ))}
      {proposal?.kind === "clarify" && <p role="status">{proposal.question}</p>}
      {proposal?.kind === "operation" && (
        <div className="space-y-2">
          <strong>
            {proposal.operation.tool === "record.image.update"
              ? t("operations.title.updateImage")
              : proposal.operation.tool === "record.order.update"
                ? t("operations.title.updateOrder")
                : t("operations.updateGoal")}
          </strong>
          <p>
            {proposal.operation.tool === "record.order.update"
              ? `${proposal.operation.targetQuery} → ${proposal.operation.placement} ${proposal.operation.anchorQuery}`
              : proposal.operation.tool === "record.image.update"
                ? `${proposal.operation.targetId} · ${proposal.operation.value}`
                : proposal.operation.value}
          </p>
          <button
            className="cc-outline-button"
            onClick={() => openOperations(sourceId, proposal.operation)}
          >
            {t("command.reviewOperation")}
          </button>
        </div>
      )}
      {proposal?.kind === "development" && (
        <>
          <ol className="list-inside list-decimal space-y-2">
            {steps.map((step, index) => {
              const worker = workers?.get(index);
              const repository = repositories.find(({ id }) => id === step.repositoryId);
              const stepKind = step.kind ?? "develop";
              return (
                <li key={index}>
                  <div className="inline-flex flex-wrap items-center gap-1.5 align-baseline">
                    <strong>{step.title}</strong>
                    <span
                      data-testid="proposal-step-kind"
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                        stepKind === "integrate"
                          ? "border-violet-400/40 bg-violet-500/15 text-violet-200"
                          : "border-cyan-400/35 bg-cyan-500/10 text-cyan-200"
                      }`}
                    >
                      {t(`taskCard.kind.${stepKind}`)}
                    </span>
                  </div>
                  <p className="text-xs text-muted">
                    {step.repositoryId === PrimaryTeamRepositoryId
                      ? t("projectForm.template.primaryRepository")
                      : repository?.name}
                    {step.requiredCheck &&
                      ` · ${t("command.requiredCheck", { check: step.requiredCheck })}`}
                  </p>
                  <p className="text-xs text-muted">
                    {worker
                      ? `${worker.name} · ${worker.executor}`
                      : t(
                          step.requiredCheck ? "command.checkUnavailable" : "command.connectRunner",
                        )}
                  </p>
                  {step.prerequisitePositions.map((position) => (
                    <p key={position} className="text-xs text-muted">
                      {t("plan.prerequisite")}: {steps[position]?.title}
                    </p>
                  ))}
                  <p>{step.instructions}</p>
                </li>
              );
            })}
          </ol>
          <button
            type="button"
            className="cc-outline-button"
            disabled={team.me.role !== "owner" || workers?.size !== steps.length}
            onClick={reviewPlan}
          >
            {t("command.reviewPlan")}
          </button>
        </>
      )}
      {draftError && <p role="alert">{t("command.existingDraft")}</p>}
    </div>
  );
}
