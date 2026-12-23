import {
  teamDeliveryChecksPassed,
  type TeamOperationsHandoff,
  type TeamReviewInput,
  type TeamTask,
} from "@agentdesk/shared";
import { useState } from "react";
import { useTranslation } from "react-i18next";

export function TeamTaskReview({
  task,
  busy,
  onReview,
}: {
  task: TeamTask;
  busy: boolean;
  onReview: (input: TeamReviewInput) => void;
}) {
  const { t } = useTranslation("team");
  const [note, setNote] = useState("");
  const [includeHandoff, setIncludeHandoff] = useState(false);
  const [interfaceVersion, setInterfaceVersion] = useState("");
  const [instructions, setInstructions] = useState("");
  if (task.status === "approved" || task.status === "cancelled") return null;
  const expectedDelivery =
    task.status === "submitted" && task.delivery
      ? { attempt: task.attempt, revision: task.delivery.revision }
      : undefined;
  const canRegisterHandoff = task.kind === "integrate" && task.status === "submitted";
  const handoffSelected = canRegisterHandoff && includeHandoff;
  const disabled = busy || !note.trim();
  const operationsHandoff: TeamOperationsHandoff | undefined = handoffSelected
    ? { environment: "test", interfaceVersion, instructions }
    : undefined;
  function review(action: TeamReviewInput["action"]) {
    onReview({
      action,
      note,
      expectedDelivery,
      operationsHandoff: action === "approve" ? operationsHandoff : undefined,
    });
  }
  return (
    <div className="team-review">
      <label className="cc-field">
        {t("taskReview.note")}
        <input
          aria-label={t("taskReview.noteAria", { title: task.title })}
          value={note}
          onChange={(event) => setNote(event.currentTarget.value)}
          placeholder={t("taskReview.notePlaceholder")}
          maxLength={4000}
        />
      </label>
      {canRegisterHandoff ? (
        <fieldset
          className="mb-3 space-y-2 rounded-lg border border-border p-3 text-sm"
          disabled={busy}
        >
          <label className="flex items-center gap-2">
            <input
              className="accent-brand"
              type="checkbox"
              checked={includeHandoff}
              onChange={(event) => setIncludeHandoff(event.currentTarget.checked)}
            />
            {t("taskReview.registerHandoff")}
          </label>
          {handoffSelected ? (
            <>
              <p className="text-muted">{t("taskReview.targetEnvironment")}</p>
              <label className="cc-field">
                {t("taskReview.interfaceVersion")}
                <input
                  value={interfaceVersion}
                  onChange={(event) => setInterfaceVersion(event.currentTarget.value)}
                  maxLength={100}
                />
              </label>
              <label className="cc-field">
                {t("taskReview.requirements")}
                <textarea
                  rows={3}
                  value={instructions}
                  onChange={(event) => setInstructions(event.currentTarget.value)}
                  maxLength={2000}
                />
              </label>
            </>
          ) : null}
        </fieldset>
      ) : null}
      <div>
        <TeamTaskReviewActions
          task={task}
          disabled={disabled}
          operationsHandoff={operationsHandoff}
          review={review}
        />
        <button disabled={disabled} onClick={() => review("cancel")}>
          {t("taskReview.cancel")}
        </button>
      </div>
    </div>
  );
}

function TeamTaskReviewActions({
  task,
  disabled,
  operationsHandoff,
  review,
}: {
  task: TeamTask;
  disabled: boolean;
  operationsHandoff?: TeamOperationsHandoff;
  review: (action: TeamReviewInput["action"]) => void;
}) {
  const { t } = useTranslation("team");
  if (task.status === "blocked") {
    return (
      <button disabled={disabled} onClick={() => review("retry")}>
        {t("taskReview.retry")}
      </button>
    );
  }
  if (task.status !== "submitted") return null;
  const approvalBlocked =
    disabled ||
    !teamDeliveryChecksPassed(task) ||
    (operationsHandoff &&
      (!operationsHandoff.interfaceVersion.trim() || !operationsHandoff.instructions.trim()));
  return (
    <>
      <button disabled={approvalBlocked} onClick={() => review("approve")}>
        {operationsHandoff ? t("taskReview.approveAndHandoff") : t("taskReview.approve")}
      </button>
      <button disabled={disabled} onClick={() => review("revise")}>
        {t("taskReview.return")}
      </button>
    </>
  );
}
