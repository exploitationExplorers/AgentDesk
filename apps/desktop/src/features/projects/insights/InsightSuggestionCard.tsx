import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { InsightSuggestion } from "@agentdesk/shared";
import { Badge } from "@agentdesk/ui";

export function InsightSuggestionCard({
  suggestion,
  selected,
  disabled,
  onSelect,
}: {
  suggestion: InsightSuggestion;
  selected: boolean;
  disabled: boolean;
  onSelect: (selected: boolean) => void;
}) {
  const { t } = useTranslation("projects");
  return (
    <article className="rounded-xl border p-4 text-xs">
      <label className="flex items-start gap-2 text-sm font-medium">
        <input
          type="checkbox"
          className="mt-1"
          checked={selected}
          disabled={Boolean(suggestion.taskId) || disabled}
          onChange={(event) => onSelect(event.target.checked)}
        />
        <span>{suggestion.title}</span>
      </label>
      <div className="my-3 flex flex-wrap gap-2">
        <Badge>{t(`insights.suggestion.${suggestion.status}`)}</Badge>
        <Badge tone={suggestion.priority === "high" ? "warning" : "neutral"}>
          {t("insights.priorityLabel", { value: t(`insights.priority.${suggestion.priority}`) })}
        </Badge>
        <Badge>
          {t("insights.effortLabel", { value: t(`insights.effort.${suggestion.effort}`) })}
        </Badge>
      </div>
      <p className="whitespace-pre-wrap leading-5 text-muted">{suggestion.rationale}</p>
      <p className="mt-2 whitespace-pre-wrap leading-5">{suggestion.proposal}</p>
      <blockquote className="mt-3 border-l-2 border-brand/40 pl-3 leading-5 text-muted">
        {suggestion.sourceQuote}
      </blockquote>
      <div className="mt-3 space-y-1">
        <h4 className="font-medium">{t("insights.evidence")}</h4>
        {suggestion.evidence.length ? (
          suggestion.evidence.map((item, index) => (
            <p key={index} className="break-words leading-5 text-muted">
              <code className="break-all">{item.path}</code>: {item.detail}
            </p>
          ))
        ) : (
          <p className="text-muted">{t("insights.noEvidence")}</p>
        )}
      </div>
      <div className="mt-3">
        <h4 className="font-medium">{t("insights.acceptance")}</h4>
        <ul className="mt-1 list-disc space-y-1 pl-4 text-muted">
          {suggestion.acceptance.map((item, index) => (
            <li key={index}>{item}</li>
          ))}
        </ul>
      </div>
      {suggestion.taskId && (
        <Link
          to="/code"
          search={{ task: suggestion.taskId }}
          className="mt-3 inline-block text-brand"
        >
          {t("insights.viewTask")}
        </Link>
      )}
    </article>
  );
}
