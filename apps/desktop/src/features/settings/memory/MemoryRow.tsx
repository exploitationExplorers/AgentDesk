import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Brain, Check, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Memory } from "@agentdesk/shared";
import { Badge, Button, Textarea } from "@agentdesk/ui";
import { api } from "../../../lib/api";
import { isMemoryExpired, memoryStatus } from "./memory-status";

function formatMemoryDate(iso: string, locale?: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(locale);
}

export function MemoryRow({ item, reviewTarget }: { item: Memory; reviewTarget?: Memory }) {
  const { t, i18n } = useTranslation("settings");
  const client = useQueryClient();
  const [editor, setEditor] = useState<"correction" | "deletion" | null>(null);
  const [text, setText] = useState(item.text);
  const mutation = useMutation({
    mutationFn: async (action: "approve" | "correct" | "delete") => {
      if (action === "approve") return await api.approveMemory(item.id);
      if (action === "correct") return await api.correctMemory(item.id, text.trim());
      return await api.deleteMemory(item.id);
    },
    onSuccess: () => {
      setEditor(null);
      void client.invalidateQueries({ queryKey: ["memories"] });
    },
  });
  const status = memoryStatus(item);
  const candidate = status === "candidate";
  const canReplace = reviewTarget?.status === "active" && !isMemoryExpired(reviewTarget);
  return (
    <div className="flex items-start gap-3 border-b border-border/60 p-4 last:border-b-0">
      <Brain className="mt-1 h-4 w-4 shrink-0 text-muted" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="brand">{t(`memory.kind.${item.kind}`)}</Badge>
          <Badge tone={candidate ? "warning" : status === "active" ? "success" : "neutral"}>
            {t(`memory.status.${status}`)}
          </Badge>
          <Badge>{t(`memory.scope.${item.scope}`)}</Badge>
          <Badge>{t(`memory.source.${item.source}`)}</Badge>
        </div>
        {editor === "correction" ? (
          <div className="mt-3 grid gap-2">
            <Textarea
              aria-label={t("memory.row.editContent")}
              value={text}
              onChange={(event) => setText(event.target.value)}
              maxLength={500}
              rows={3}
              disabled={mutation.isPending}
            />
            <p className="text-xs text-subtle">{t("memory.row.correctionDescription")}</p>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="primary"
                loading={mutation.isPending}
                disabled={text.trim().length < 2 || text.trim() === item.text}
                onClick={() => mutation.mutate("correct")}
              >
                {t("memory.row.saveCorrection")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={mutation.isPending}
                onClick={() => setEditor(null)}
              >
                {t("memory.cancel")}
              </Button>
            </div>
          </div>
        ) : (
          <p className="mt-2 whitespace-pre-wrap break-words text-[13px] leading-7">{item.text}</p>
        )}
        {item.reviewTargetId ? (
          <p className="mt-2 break-words text-xs leading-6 text-subtle">
            {canReplace
              ? t("memory.row.replaceDescription", { text: reviewTarget.text })
              : t("memory.row.originalChanged")}
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] leading-5 text-subtle">
          <span>
            {t("memory.row.updated", {
              date: formatMemoryDate(item.updatedAt, i18n.resolvedLanguage),
            })}
          </span>
          <span className="break-all">
            {t("memory.row.namespace", { namespace: item.namespace })}
          </span>
          {item.expiresAt ? (
            <span>
              {t("memory.row.expires", {
                date: formatMemoryDate(item.expiresAt, i18n.resolvedLanguage),
              })}
            </span>
          ) : null}
        </div>
        {item.evidence ? (
          <p className="mt-1 break-words text-[11px] leading-5 text-subtle">
            {t("memory.row.evidence", { evidence: item.evidence })}
          </p>
        ) : null}
        {item.conversationId ? (
          <p className="mt-1 break-all text-[11px] text-subtle">
            {t("memory.row.conversation", { conversationId: item.conversationId })}
          </p>
        ) : null}
        {editor === null ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {candidate ? (
              <Button
                size="sm"
                variant="primary"
                loading={mutation.isPending && mutation.variables === "approve"}
                disabled={mutation.isPending || (Boolean(item.reviewTargetId) && !canReplace)}
                onClick={() => mutation.mutate("approve")}
              >
                <Check className="h-3.5 w-3.5" />
                {item.reviewTargetId ? t("memory.row.approveReplacement") : t("memory.row.approve")}
              </Button>
            ) : null}
            {item.status !== "superseded" && !item.reviewTargetId ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={mutation.isPending}
                onClick={() => {
                  mutation.reset();
                  setText(item.text);
                  setEditor("correction");
                }}
              >
                <Pencil className="h-3 w-3" />
                {t("memory.row.correct")}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              disabled={mutation.isPending}
              onClick={() => {
                mutation.reset();
                setEditor("deletion");
              }}
            >
              <Trash2 className="h-3 w-3" />
              {t("memory.row.delete")}
            </Button>
          </div>
        ) : null}
        {editor === "deletion" ? (
          <div className="mt-3 rounded-xl border border-border bg-surface-2 p-3">
            <p className="text-xs leading-6">{t("memory.row.deleteDescription")}</p>
            <div className="mt-2 flex gap-2">
              <Button
                size="sm"
                variant="danger"
                loading={mutation.isPending}
                onClick={() => mutation.mutate("delete")}
              >
                {t("memory.row.confirmDelete")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={mutation.isPending}
                onClick={() => setEditor(null)}
              >
                {t("memory.cancel")}
              </Button>
            </div>
          </div>
        ) : null}
        {mutation.isError ? (
          <p role="alert" className="mt-2 text-xs text-danger">
            {mutation.error.message}
          </p>
        ) : null}
      </div>
    </div>
  );
}
