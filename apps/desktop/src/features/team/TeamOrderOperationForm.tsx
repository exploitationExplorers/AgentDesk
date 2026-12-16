import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  TeamOrderPlanResult,
  type TeamOperationDraft,
  type TeamOperationEnvironment,
  type TeamOperationInput,
  type TeamOrderConnectorSummary,
  type TeamOrderPlacement,
  type TeamOrderPreviewRequest,
} from "@agentdesk/shared";
import { teamErrorMessage, teamRequest } from "./team-api";

type OrderDraft = Extract<TeamOperationDraft, { tool: "record.order.update" }>;

interface TeamOrderOperationFormProps {
  canTest: boolean;
  canProduction: boolean;
  roomId: string;
  token: string;
  sourceMessageId?: string;
  connectors: TeamOrderConnectorSummary[];
  initialDraft?: OrderDraft;
  submitting: boolean;
  onSubmitOperation: (input: Extract<TeamOperationInput, { tool: "record.order.update" }>) => void;
}

export function TeamOrderOperationForm({
  roomId,
  canTest,
  canProduction,
  token,
  sourceMessageId,
  connectors,
  initialDraft,
  submitting,
  onSubmitOperation,
}: TeamOrderOperationFormProps) {
  const { t } = useTranslation("team");
  const [environment, setEnvironment] = useState<TeamOperationEnvironment>(
    initialDraft?.environment ?? (canTest ? "test" : "production"),
  );
  const [targetQuery, setTargetQuery] = useState(initialDraft?.targetQuery ?? "");
  const [anchorQuery, setAnchorQuery] = useState(initialDraft?.anchorQuery ?? "");
  const [targetId, setTargetId] = useState("");
  const [anchorId, setAnchorId] = useState("");
  const [placement, setPlacement] = useState<TeamOrderPlacement>(
    initialDraft?.placement ?? "before",
  );

  const previewMutation = useMutation({
    mutationFn: async (payload: TeamOrderPreviewRequest) =>
      TeamOrderPlanResult.parse(
        await teamRequest<unknown>("/operations/order-preview", token, payload),
      ),
  });

  const { reset: resetPreview } = previewMutation;

  // Clear stale candidates, selected IDs, and previews whenever project or environment changes.
  useEffect(() => {
    setTargetId("");
    setAnchorId("");
    resetPreview();
  }, [roomId, environment, resetPreview]);

  const connectorForEnv = (env: TeamOperationEnvironment) =>
    connectors.find((item) => item.environment === env);

  const envStatusText = (env: TeamOperationEnvironment) => {
    if (!(env === "test" ? canTest : canProduction)) return t("access.blocked");
    const connector = connectorForEnv(env);
    if (!connector) {
      return env === "production"
        ? t("operations.order.productionLocked")
        : t("operations.order.environmentUnconfigured");
    }
    return connector.enabled
      ? t("operations.order.environmentReady", { name: connector.name })
      : t("operations.order.environmentDisabled", { name: connector.name });
  };

  function runPreview(overrides?: { targetId?: string; anchorId?: string }) {
    const nextTargetId = overrides?.targetId ?? targetId;
    const nextAnchorId = overrides?.anchorId ?? anchorId;
    const payload: TeamOrderPreviewRequest = {
      environment,
      placement,
      ...(nextTargetId ? { targetId: nextTargetId } : { targetQuery: targetQuery.trim() }),
      ...(nextAnchorId ? { anchorId: nextAnchorId } : { anchorQuery: anchorQuery.trim() }),
    };
    previewMutation.mutate(payload);
  }

  const plan = previewMutation.data;
  const busy = previewMutation.isPending || submitting;
  const canPreview =
    (environment === "test" ? canTest : canProduction) &&
    !busy &&
    (Boolean(targetId) || Boolean(targetQuery.trim())) &&
    (Boolean(anchorId) || Boolean(anchorQuery.trim()));

  return (
    <div className="space-y-3 rounded-xl border border-border bg-surface p-4 text-sm">
      <div
        className="grid gap-2 sm:grid-cols-2"
        role="radiogroup"
        aria-label={t("operations.order.environment")}
      >
        {(["test", "production"] as const).map((env) => {
          const active = environment === env;
          return (
            <button
              key={env}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={busy || !(env === "test" ? canTest : canProduction)}
              onClick={() => setEnvironment(env)}
              className={`flex flex-col items-start rounded-lg border px-3 py-2 text-left transition ${
                active ? "border-brand bg-surface-2" : "border-border bg-surface"
              }`}
            >
              <span className="font-medium">
                {env === "test"
                  ? t("operations.testEnvironment")
                  : t("operations.productionEnvironment")}
              </span>
              <span className="text-xs text-muted">{envStatusText(env)}</span>
            </button>
          );
        })}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="cc-field">
          {t("operations.order.targetQuery")}
          <input
            disabled={busy}
            maxLength={160}
            value={targetQuery}
            onChange={(event) => {
              setTargetQuery(event.currentTarget.value);
              setTargetId("");
              previewMutation.reset();
            }}
          />
        </label>
        <label className="cc-field">
          {t("operations.order.anchorQuery")}
          <input
            disabled={busy}
            maxLength={160}
            value={anchorQuery}
            onChange={(event) => {
              setAnchorQuery(event.currentTarget.value);
              setAnchorId("");
              previewMutation.reset();
            }}
          />
        </label>
      </div>

      <label className="cc-field">
        {t("operations.order.placement")}
        <select
          disabled={busy}
          value={placement}
          onChange={(event) => {
            setPlacement(event.currentTarget.value === "after" ? "after" : "before");
            previewMutation.reset();
          }}
        >
          <option value="before">{t("operations.order.before")}</option>
          <option value="after">{t("operations.order.after")}</option>
        </select>
      </label>

      <p className="text-xs text-muted">{t("operations.order.readOnlyNotice")}</p>

      <button
        type="button"
        className="cc-outline-button"
        disabled={!canPreview}
        onClick={() => runPreview()}
      >
        {previewMutation.isPending
          ? t("operations.order.previewing")
          : t("operations.order.runPreview")}
      </button>

      {previewMutation.error ? (
        <p role="alert" className="text-danger">
          {teamErrorMessage(previewMutation.error, t("error"))}
        </p>
      ) : null}

      {plan?.kind === "not_found" ? (
        <p role="status" className="rounded-lg border border-border bg-surface-2 p-3 text-muted">
          {t("operations.order.notFound", {
            query: plan.query,
            environment:
              plan.environment === "test"
                ? t("operations.testEnvironment")
                : t("operations.productionEnvironment"),
          })}
        </p>
      ) : null}

      {plan?.kind === "already_satisfied" ? (
        <p role="status" className="rounded-lg border border-border bg-surface-2 p-3 text-muted">
          {t("operations.order.alreadySatisfied", {
            target: plan.target.name,
            targetPos: plan.target.position,
            anchor: plan.anchor.name,
            anchorPos: plan.anchor.position,
            placement:
              plan.placement === "before"
                ? t("operations.order.before")
                : t("operations.order.after"),
          })}
        </p>
      ) : null}

      {plan?.kind === "blocked" ? (
        <div role="alert" className="space-y-1 rounded-lg border border-danger/40 bg-surface-2 p-3">
          <strong className="text-danger">{t("operations.order.blockedTitle")}</strong>
          <p className="text-xs text-muted">{plan.detail}</p>
        </div>
      ) : null}

      {plan?.kind === "ambiguous" ? (
        <div className="space-y-3 rounded-lg border border-border bg-surface-2 p-3">
          <strong>{t("operations.order.ambiguousTitle")}</strong>
          {plan.targetCandidates.length > 1 ? (
            <label className="cc-field">
              {t("operations.order.selectTarget")}
              <select value={targetId} onChange={(event) => setTargetId(event.currentTarget.value)}>
                <option value="">{t("imageRecords.selectPlaceholder")}</option>
                {plan.targetCandidates.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({item.id} · #{item.position} · {item.orderValue})
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {plan.anchorCandidates.length > 1 ? (
            <label className="cc-field">
              {t("operations.order.selectAnchor")}
              <select value={anchorId} onChange={(event) => setAnchorId(event.currentTarget.value)}>
                <option value="">{t("imageRecords.selectPlaceholder")}</option>
                {plan.anchorCandidates.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({item.id} · #{item.position} · {item.orderValue})
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <button
            type="button"
            className="cc-primary"
            disabled={
              busy ||
              (plan.targetCandidates.length > 1 && !targetId) ||
              (plan.anchorCandidates.length > 1 && !anchorId)
            }
            onClick={() =>
              runPreview({
                targetId: targetId || plan.targetCandidates[0]?.id,
                anchorId: anchorId || plan.anchorCandidates[0]?.id,
              })
            }
          >
            {t("operations.order.runPreview")}
          </button>
        </div>
      ) : null}

      {plan?.kind === "ready" ? (
        <div className="space-y-2 rounded-lg border border-brand/40 bg-surface-2 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>
              {plan.preview.target.name} ({plan.preview.target.id})
            </strong>
            <span className="text-xs text-muted">
              {plan.preview.environment === "test"
                ? t("operations.testEnvironment")
                : t("operations.productionEnvironment")}{" "}
              · {plan.preview.connectorName}
            </span>
          </div>
          <p className="font-medium">
            {t("operations.order.positionChange", {
              before: plan.preview.beforePosition,
              after: plan.preview.afterPosition,
              total: plan.preview.target.totalCount,
            })}
          </p>
          <p className="text-xs">
            {t("operations.order.valueChange", {
              field: plan.preview.orderField,
              before: plan.preview.beforeValue,
              after: plan.preview.afterValue,
            })}
          </p>
          <p className="text-xs text-muted">
            {t("operations.order.anchorSummary", {
              name: plan.preview.anchor.name,
              position: plan.preview.anchor.position,
              field: plan.preview.orderField,
              value: plan.preview.anchor.orderValue,
            })}
          </p>
          <p className="text-xs text-muted">
            {t("operations.order.changedFields", {
              fields: plan.preview.changedFields.join(", "),
            })}{" "}
            · {plan.preview.preservedFieldsNote}
          </p>
          <p className="text-xs text-muted">
            {t("operations.order.basis")}: {plan.preview.basis}
          </p>
          <ul className="list-disc space-y-1 pl-4 text-xs text-muted">
            {plan.preview.risks.map((risk, index) => (
              <li key={index}>{risk}</li>
            ))}
          </ul>
          <button
            type="button"
            className="cc-primary"
            disabled={busy}
            onClick={() =>
              onSubmitOperation({
                requestId: crypto.randomUUID(),
                sourceMessageId,
                tool: "record.order.update",
                environment: plan.preview.environment,
                targetId: plan.preview.target.id,
                anchorId: plan.preview.anchor.id,
                placement: plan.preview.placement,
              })
            }
          >
            {t("operations.order.submitPending")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
