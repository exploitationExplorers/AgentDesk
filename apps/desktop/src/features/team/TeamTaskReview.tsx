import {
  teamDeliveryChecksPassed,
  type TeamMessage,
  type TeamOperationsHandoff,
  type TeamReviewInput,
  type TeamTask,
} from "@agentdesk/shared";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { truncateMessageExcerpt } from "./team-chat-graph";

const MAX_EVIDENCE_OPTION_EXCERPT = 48;

export function TeamTaskReview({
  task,
  busy,
  evidence,
  onReview,
}: {
  task: TeamTask;
  busy: boolean;
  evidence: readonly TeamMessage[];
  onReview: (input: TeamReviewInput) => void;
}) {
  const { t } = useTranslation("team");
  const evidenceSelectId = useId();
  const evidenceHintId = useId();
  const evidenceLockId = useId();
  const [note, setNote] = useState("");
  const [selectedEvidenceId, setSelectedEvidenceId] = useState("");
  const [includeHandoff, setIncludeHandoff] = useState(false);
  const [interfaceVersion, setInterfaceVersion] = useState("");
  const [instructions, setInstructions] = useState("");
  if (task.status === "approved" || task.status === "cancelled") return null;
  const expectedDelivery =
    task.status === "submitted" && task.delivery
      ? { attempt: task.attempt, revision: task.delivery.revision }
      : undefined;
  const showEvidencePicker = task.status === "submitted" && evidence.length > 0;
  // Re-validate selection against current evidence so stale IDs are never submitted.
  const selectedEvidence = showEvidencePicker
    ? evidence.find((message) => message.id === selectedEvidenceId)
    : undefined;
  const hasSelectedEvidence = Boolean(selectedEvidence);
  const canRegisterHandoff = task.kind === "integrate" && task.status === "submitted";
  const handoffSelected = canRegisterHandoff && includeHandoff;
  const disabled = busy || !note.trim();
  const operationsHandoff: TeamOperationsHandoff | undefined = handoffSelected
    ? { environment: "test", interfaceVersion, instructions }
    : undefined;
  function formatFilesLabel(files: number) {
    return files === 1
      ? t("taskReview.evidenceFilesOne", { count: files })
      : t("taskReview.evidenceFiles", { count: files });
  }
  function review(action: TeamReviewInput["action"]) {
    if (selectedEvidence && (action === "approve" || action === "cancel")) return;
    onReview({
      action,
      note,
      expectedDelivery,
      operationsHandoff: action === "approve" ? operationsHandoff : undefined,
      ...(action === "revise" && selectedEvidence
        ? { evidenceMessageId: selectedEvidence.id }
        : {}),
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
      {showEvidencePicker ? (
        <section className="my-2.5 space-y-2 rounded-xl border border-border/70 bg-muted/5 p-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={evidenceSelectId} className="font-medium">
              {t("taskReview.evidenceLabel")}
            </label>
            <span className="rounded-full border border-border/70 bg-muted/10 px-2 py-0.5 text-[11px] text-muted">
              {t("taskReview.evidenceCount", { count: evidence.length })}
            </span>
          </div>
          <select
            id={evidenceSelectId}
            className="w-full rounded-lg border border-border bg-transparent px-2.5 py-1.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            value={selectedEvidence?.id ?? ""}
            disabled={busy}
            aria-describedby={
              selectedEvidence ? `${evidenceHintId} ${evidenceLockId}` : evidenceHintId
            }
            onChange={(event) => setSelectedEvidenceId(event.currentTarget.value)}
          >
            <option value="">{t("taskReview.evidenceNone")}</option>
            {evidence.map((message) => (
              <option key={message.id} value={message.id}>
                {formatEvidenceOption(
                  message,
                  t("taskReview.evidenceDefaultAuthor"),
                  message.reviewedDiff ? formatFilesLabel(message.reviewedDiff.files) : undefined,
                )}
              </option>
            ))}
          </select>
          <p id={evidenceHintId} className="text-[11px] leading-relaxed text-muted">
            {t("taskReview.evidenceHint")}
          </p>
          {selectedEvidence ? (
            <>
              <div className="space-y-1.5 rounded-lg border border-brand/25 bg-brand/5 px-2.5 py-2">
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-muted">
                  <span className="font-medium text-brand">
                    #{selectedEvidence.seq} ·{" "}
                    {selectedEvidence.authorConnectionName?.trim() ||
                      t("taskReview.evidenceDefaultAuthor")}
                  </span>
                  {selectedEvidence.reviewedDiff ? (
                    <span className="flex flex-wrap items-center gap-1">
                      <span
                        className="max-w-[10rem] truncate rounded-full border border-border/70 bg-muted/10 px-2 py-0.5 font-mono"
                        title={selectedEvidence.reviewedDiff.revision}
                      >
                        {selectedEvidence.reviewedDiff.revision}
                      </span>
                      <span className="rounded-full border border-border/70 bg-muted/10 px-2 py-0.5">
                        {formatFilesLabel(selectedEvidence.reviewedDiff.files)}
                      </span>
                    </span>
                  ) : null}
                </div>
                <p className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words text-xs leading-relaxed">
                  {selectedEvidence.content}
                </p>
              </div>
              <p id={evidenceLockId} className="text-[11px] leading-relaxed text-muted">
                {t("taskReview.evidenceReviseOnly")}
              </p>
            </>
          ) : null}
        </section>
      ) : null}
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
          evidenceSelected={hasSelectedEvidence}
          operationsHandoff={operationsHandoff}
          review={review}
        />
        <button disabled={disabled || hasSelectedEvidence} onClick={() => review("cancel")}>
          {t("taskReview.cancel")}
        </button>
      </div>
    </div>
  );
}

function formatEvidenceOption(
  message: TeamMessage,
  fallbackAuthor: string,
  filesLabel?: string,
): string {
  const author = message.authorConnectionName?.trim() || fallbackAuthor;
  const excerpt = truncateMessageExcerpt(message.content, MAX_EVIDENCE_OPTION_EXCERPT);
  return [`#${message.seq}`, author, filesLabel, excerpt].filter(Boolean).join(" · ");
}

function TeamTaskReviewActions({
  task,
  disabled,
  evidenceSelected,
  operationsHandoff,
  review,
}: {
  task: TeamTask;
  disabled: boolean;
  evidenceSelected: boolean;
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
    evidenceSelected ||
    !teamDeliveryChecksPassed(task) ||
    Boolean(
      operationsHandoff &&
      (!operationsHandoff.interfaceVersion.trim() || !operationsHandoff.instructions.trim()),
    );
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
