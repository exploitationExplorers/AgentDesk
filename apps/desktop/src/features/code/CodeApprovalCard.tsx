import { useMutation } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Approval } from "@agentdesk/shared";
import { Button } from "@agentdesk/ui";
import { approvalDisplay } from "../approvals/approval-display";
import { codeApi, type CodeSource } from "./api";

export function CodeApprovalCard({
  approval,
  source,
  refresh,
}: {
  approval: Approval;
  source: CodeSource;
  refresh: () => void;
}) {
  const { t } = useTranslation("approvals");
  const [answer, setAnswer] = useState("");
  const isQuestion = approval.kind === "question";
  const display = approvalDisplay(approval, t);
  const action = useMutation({
    mutationFn: (approved: boolean) =>
      isQuestion && approved
        ? codeApi(source).answer(approval.id, answer)
        : codeApi(source).approve(approval.id, approved),
    onSuccess: refresh,
  });
  return (
    <div className="rounded-md border border-warning/30 bg-warning/5 p-4">
      <p className="flex items-center gap-2 text-sm font-medium">
        <ShieldCheck className="h-4 w-4 text-warning" />
        {isQuestion ? t("code.answerNeeded") : t("code.authorization", { title: display.title })}
      </p>
      <p className="my-3 whitespace-pre-wrap text-xs leading-5 text-muted">
        {isQuestion ? approval.detail : display.detail}
      </p>
      {display.technicalDetail ? (
        <details className="mb-3 text-xs text-subtle">
          <summary className="cursor-pointer hover:text-fg">{t("code.technicalDetail")}</summary>
          <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-surface-2 p-2 font-mono text-[11px]">
            {display.technicalDetail}
          </pre>
        </details>
      ) : null}
      {isQuestion && (
        <textarea
          aria-label={t("code.answerLabel")}
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
          className="mb-3 w-full rounded-lg border bg-surface p-2 text-sm"
        />
      )}
      {action.error && (
        <p role="alert" className="mb-2 text-xs text-danger">
          {action.error.message}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="primary"
          loading={action.isPending}
          disabled={isQuestion && !answer.trim()}
          onClick={() => action.mutate(true)}
        >
          {isQuestion ? t("code.sendAnswer") : t("approve")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={action.isPending}
          onClick={() => action.mutate(false)}
        >
          {t("reject")}
        </Button>
      </div>
    </div>
  );
}
