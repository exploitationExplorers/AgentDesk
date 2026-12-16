import { TeamSurfaceResults } from "./TeamSurfaceResults";
import type { TeamDetail, TeamOperation, TeamOperationAction } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";
import { TeamOperationsHandoffSummary } from "./TeamOperationsHandoffSummary";

export function TeamOperationCard({
  operation,
  detail,
  busy,
  act,
  restore,
  onLocateSource,
}: {
  operation: TeamOperation;
  detail: TeamDetail;
  busy: boolean;
  act: (action: TeamOperationAction["action"]) => void;
  restore?: () => void;
  onLocateSource: (messageId: string) => void;
}) {
  const { t, i18n } = useTranslation("team");
  const name = (memberId: string) =>
    detail.members.find((member) => member.id === memberId)?.name ?? t("operations.projectMember");
  const time = (at: string) => new Date(at).toLocaleString(i18n.language);
  const source = detail.messages.find((message) => message.id === operation.sourceMessageId);
  const owner = detail.me.role === "owner";
  const { connector, handoff, restoresOperationId, order } = operation.preview;
  const canVerify = operation.status === "executing" || operation.status === "needs_review";
  return (
    <article className="team-task team-operation">
      <div className="team-task-heading">
        <h3>
          {t(
            restoresOperationId
              ? order
                ? "operations.title.restoreOrder"
                : "operations.title.restoreImage"
              : order
                ? "operations.title.updateOrder"
                : connector
                  ? "operations.title.updateImage"
                  : "operations.title.updateGoal",
          )}
        </h3>
        <span role="status">{t(`operations.status.${operation.status}`)}</span>
      </div>
      <p className="team-muted">
        {detail.room.name} · {name(operation.requester.memberId)}
        {operation.requester.kind === "agent" ? ` ${t("operations.agentSuffix")}` : ""} ·{" "}
        {time(operation.requester.at)}
      </p>
      {source ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="team-muted [overflow-wrap:anywhere]">
            {t("operations.sourceMessage", { content: source.content.slice(0, 120) })}
          </p>
          <button
            className="cc-text-button"
            type="button"
            onClick={() => onLocateSource(source.id)}
          >
            {t("operations.viewSource")}
          </button>
        </div>
      ) : null}
      {connector ? (
        <p className="team-muted">
          {t("operations.connectorTarget", {
            name: connector.name,
            environment:
              connector.environment === "production"
                ? t("operations.productionEnvironment")
                : t("operations.testEnvironment"),
            target: connector.targetName,
            id: operation.preview.targetId,
          })}
        </p>
      ) : null}
      <TeamSurfaceResults operation={operation} />
      {order ? (
        <div className="space-y-1 rounded-lg border border-border bg-surface-2 p-3 text-xs">
          <p className="font-medium text-fg">
            {t("operations.order.positionChange", {
              before: order.beforePosition,
              after: order.afterPosition,
              total: order.target.totalCount,
            })}
          </p>
          <p className="text-muted">
            {t("operations.order.anchorSummary", {
              name: order.anchor.name,
              position: order.anchor.position,
              field: order.orderField,
              value: order.anchor.orderValue,
            })}
          </p>
          <p className="text-muted">
            {t("operations.order.changedFields", { fields: order.changedFields.join(", ") })} ·{" "}
            {order.preservedFieldsNote}
          </p>
          <p className="text-muted">
            {t("operations.order.basis")}: {order.basis}
          </p>
        </div>
      ) : null}
      {restoresOperationId ? (
        <p className="team-muted [overflow-wrap:anywhere]">
          {t("operations.originalOperation")} · <code>{restoresOperationId}</code>
        </p>
      ) : null}
      {handoff ? (
        <details className="space-y-2 rounded-lg border border-border p-3 text-sm" open>
          <summary className="cursor-pointer font-medium">
            {t("operations.handoff", { title: handoff.taskTitle })}
          </summary>
          <TeamOperationsHandoffSummary handoff={handoff} />
          <p className="[overflow-wrap:anywhere]">
            {t("operations.deliveryRevision")} · <code>{handoff.delivery.revision}</code>
          </p>
          <ul
            className="space-y-1 [overflow-wrap:anywhere]"
            aria-label={t("operations.integrationChecks")}
          >
            {handoff.delivery.checks.map((check, index) => (
              <li key={index}>
                {t("taskCard.checkResult", { name: check.name, code: check.exitCode })}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <dl className="team-operation-preview">
        <div>
          <dt>{t("operations.before")}</dt>
          <dd>{operation.preview.before.value || t("operations.unset")}</dd>
        </div>
        <div>
          <dt>{t("operations.after")}</dt>
          <dd>{operation.preview.after || t("operations.unset")}</dd>
        </div>
      </dl>
      {"approval" in operation ? (
        <p className="team-muted">
          {t("operations.approvedAt", {
            name: name(operation.approval.memberId),
            date: time(operation.approval.at),
          })}
        </p>
      ) : null}
      {"decision" in operation ? (
        <p className="team-muted">
          {t("operations.decidedAt", {
            name: name(operation.decision.memberId),
            date: time(operation.decision.at),
          })}
        </p>
      ) : null}
      {"execution" in operation ? (
        <div className="team-operation-readback">
          <p className="team-muted">
            {t("operations.executedAt", {
              name: name(operation.execution.memberId),
              date: time(operation.execution.at),
            })}
          </p>
          {"verified" in operation.execution && operation.execution.verified ? (
            <p className="team-muted">
              {t("operations.verifiedAt", {
                name: name(operation.execution.verified.memberId),
                date: time(operation.execution.verified.at),
              })}
            </p>
          ) : null}
          {"observed" in operation.execution ? (
            <dl className="team-operation-preview">
              <div>
                <dt>{t("operations.readback")}</dt>
                <dd>{operation.execution.observed.value || t("operations.unset")}</dd>
              </div>
              {operation.execution.orderReadback ? (
                <div>
                  <dt>{t("operations.order.receiptId")}</dt>
                  <dd className="space-y-1 text-xs">
                    <p>
                      {t("operations.order.readbackSummary", {
                        observedPos: operation.execution.orderReadback.observedPosition,
                        expectedPos: operation.execution.orderReadback.expectedPosition,
                        observedValue: operation.execution.orderReadback.observedValue,
                      })}
                    </p>
                    {operation.execution.orderReadback.nonTargetFieldsPreserved ? (
                      <p className="text-muted">{t("operations.order.nonTargetPreserved")}</p>
                    ) : null}
                    {operation.execution.orderReadback.receiptId ? (
                      <code className="break-all">
                        {operation.execution.orderReadback.receiptId}
                      </code>
                    ) : null}
                  </dd>
                </div>
              ) : null}
            </dl>
          ) : null}
        </div>
      ) : null}
      {owner && operation.status === "pending" ? (
        <div className="team-task-controls">
          <button className="cc-primary" disabled={busy} onClick={() => act("approve")}>
            {t("operations.approvePreview")}
          </button>
          <button disabled={busy} onClick={() => act("reject")}>
            {t("operations.reject")}
          </button>
        </div>
      ) : null}
      {owner && operation.status === "approved" ? (
        <div className="team-task-controls">
          <button className="cc-primary" disabled={busy} onClick={() => act("execute")}>
            {t("operations.execute")}
          </button>
          <button disabled={busy} onClick={() => act("revoke")}>
            {t("operations.revoke")}
          </button>
        </div>
      ) : null}
      {owner && canVerify ? (
        <div className="team-task-controls">
          <button disabled={busy} onClick={() => act("verify")}>
            {t("operations.verify")}
          </button>
        </div>
      ) : null}
      {restore ? (
        <div className="team-task-controls">
          <button disabled={busy} onClick={restore}>
            {t("operations.restore")}
          </button>
        </div>
      ) : null}
    </article>
  );
}
