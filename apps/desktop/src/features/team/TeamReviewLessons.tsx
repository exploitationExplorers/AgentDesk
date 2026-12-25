import { useTranslation } from "react-i18next";
import { Button } from "@agentdesk/ui";
import type { TeamExperienceLessons } from "@agentdesk/shared";

const formatDate = (value: string, locale: string) =>
  new Date(value).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });

export function TeamReviewLessons({
  lessons,
  content,
  busy,
  conflict,
  onChange,
}: {
  lessons: TeamExperienceLessons["lessons"];
  content: string;
  busy: boolean;
  conflict: boolean;
  onChange: (content: string) => void;
}) {
  const { t, i18n } = useTranslation("projects");
  if (!lessons.length) return null;

  const lines = new Set(content.split("\n").map((line) => line.trim()));
  const base = content.trimEnd();
  const rows = lessons.map((lesson) => {
    const text = lesson.content;
    const added = lines.has(text);
    const next = base ? `${base}\n${text}` : text;
    const tooLong = !added && next.length > 2000;
    const warn = added && conflict;
    return {
      lesson,
      next,
      warn,
      disabled: busy || added || tooLong,
      label: added
        ? t("knowledge.addedLesson")
        : tooLong
          ? t("knowledge.lessonTooLong")
          : t("knowledge.appendLesson"),
      tone: warn
        ? "border-border text-fg disabled:opacity-100"
        : tooLong
          ? "text-fg"
          : added
            ? "text-muted"
            : "text-brand",
    };
  });
  const warn = rows.some((row) => row.warn);

  return (
    <details
      className={`mt-3 rounded-xl border bg-surface-2/60 text-xs text-fg ${warn ? "border-warning" : "border-border"}`}
    >
      <summary className="cursor-pointer rounded px-3 py-2 font-medium text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
        {t("knowledge.lessonSources", { count: lessons.length })}
      </summary>
      <ul className="space-y-2 border-t border-border p-3">
        {rows.map((row) => (
          <li
            key={row.lesson.messageId}
            className={`rounded-lg border p-2 ${row.warn ? "border-border bg-warning/10" : "border-border"}`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium break-all">
                {t("knowledge.reviewer", { id: row.lesson.reviewerConnectionId.slice(0, 8) })}
              </span>
              <time dateTime={row.lesson.createdAt} className="text-muted">
                {formatDate(row.lesson.createdAt, i18n.language)}
              </time>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={row.disabled}
                onClick={() => onChange(row.next)}
                className={`ml-auto max-w-full whitespace-normal ${row.tone}`}
              >
                {row.label}
              </Button>
            </div>
            <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
              {row.lesson.content}
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}
