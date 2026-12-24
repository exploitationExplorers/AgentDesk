import { Info, UserCheck } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";

interface TeamChatReviewerProps {
  options: { id: string; label: string }[];
  value: string;
  onChange: (id: string) => void;
  disabled: boolean;
}

export function TeamChatReviewer({ options, value, onChange, disabled }: TeamChatReviewerProps) {
  const { t } = useTranslation("team");
  const hintId = useId();

  if (!options.length) return null;

  const selected = options.find((option) => option.id === value);
  const selectValue = selected ? value : "";
  const hasReviewer = Boolean(selected);

  return (
    <div className="inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1">
      <span
        className={`inline-flex max-w-full items-center gap-1.5 rounded-full border pl-2.5 pr-1 text-xs transition-colors focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20 ${
          hasReviewer
            ? "border-brand/40 bg-surface-2 text-fg"
            : "border-border bg-surface-2 text-muted hover:text-fg"
        } ${disabled ? "opacity-50" : ""}`}
      >
        <UserCheck
          aria-hidden="true"
          size={13}
          className={`shrink-0 ${hasReviewer ? "text-brand" : "text-muted"}`}
        />
        {hasReviewer ? (
          <span
            aria-hidden="true"
            className="shrink-0 border-r border-border pr-1.5 font-medium text-muted"
          >
            {t("review.selector")}
          </span>
        ) : null}
        <select
          aria-label={t("review.selector")}
          aria-describedby={hasReviewer ? hintId : undefined}
          value={selectValue}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          className="min-w-0 max-w-36 cursor-pointer truncate bg-transparent py-1 text-xs text-inherit focus:outline-none disabled:cursor-not-allowed"
        >
          <option value="">{hasReviewer ? t("review.none") : t("review.selector")}</option>
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      </span>
      {hasReviewer ? (
        <span
          id={hintId}
          role="note"
          className="inline-flex max-w-full items-center gap-1 text-[11px] leading-snug text-muted"
        >
          <Info aria-hidden="true" size={12} className="shrink-0 text-brand" />
          <span className="break-words">{t("review.privacyHint")}</span>
        </span>
      ) : null}
    </div>
  );
}
