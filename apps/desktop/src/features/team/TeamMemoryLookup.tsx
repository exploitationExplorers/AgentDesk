import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { BookOpenCheck, Search } from "lucide-react";
import { TeamMemoryBrief, TeamMemoryRecallInput } from "@agentdesk/shared";
import { Button } from "@agentdesk/ui";
import { teamRequest } from "./team-api";

interface Props {
  roomId: string;
  token: string;
}

export function TeamMemoryLookup({ roomId, token }: Props) {
  const { t } = useTranslation("team");
  const [query, setQuery] = useState("");
  const [environment, setEnvironment] =
    useState<TeamMemoryRecallInput["environment"]>("development");
  const recall = useMutation({
    mutationFn: async (input: TeamMemoryRecallInput) => {
      const result = TeamMemoryBrief.parse(
        await teamRequest<unknown>("/memory/recall", token, input),
      );
      if (result.roomId !== roomId) throw new Error("TEAM_MEMORY_SCOPE_MISMATCH");
      return result;
    },
    gcTime: 0,
  });
  const result = recall.data;
  return (
    <section className="grid gap-3 rounded-xl border border-border bg-surface p-4 lg:col-span-2">
      <h3 className="flex items-center gap-2 font-medium">
        <BookOpenCheck className="text-brand" size={16} />
        {t("memory.title")}
      </h3>
      <p className="text-xs text-muted">{t("memory.description")}</p>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (query.trim() && !recall.isPending)
            recall.mutate({ query: query.trim(), environment });
        }}
      >
        <input
          type="search"
          maxLength={2000}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            recall.reset();
          }}
          aria-label={t("memory.query")}
          placeholder={t("memory.query")}
          className="min-w-40 flex-1 rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm"
        />
        <select
          value={environment}
          aria-label={t("memory.environment")}
          className="rounded-lg border border-border bg-surface px-2 text-sm"
          onChange={(event) => {
            setEnvironment(TeamMemoryRecallInput.shape.environment.parse(event.target.value));
            recall.reset();
          }}
        >
          {(["development", "test", "production"] as const).map((value) => (
            <option key={value} value={value}>
              {t(`memory.${value}`)}
            </option>
          ))}
        </select>
        <Button type="submit" size="sm" disabled={!query.trim() || recall.isPending}>
          <Search size={14} />
          {t("memory.search")}
        </Button>
      </form>
      <div aria-live="polite" className="grid gap-2 text-xs">
        {recall.isError && (
          <p role="alert" className="text-danger">
            {t("memory.error")}
          </p>
        )}
        {result && !result.references.length && !result.handoffs.length && (
          <p className="text-muted">{t("memory.empty")}</p>
        )}
        {result?.references.map((reference) => (
          <div key={reference.entryId} className="flex flex-wrap gap-2">
            <strong>{reference.title}</strong>
            <span className="text-muted">
              {t("memory.sourceVersion", { source: reference.source, version: reference.version })}
            </span>
          </div>
        ))}
        {result?.handoffs.map((receipt) => (
          <article key={receipt.taskId} className="space-y-1 rounded-lg bg-surface-2 p-3">
            <strong>{receipt.title}</strong>
            <p>{receipt.summary}</p>
            <span className="text-muted">
              {t(`memory.${receipt.environment}`)} ·{" "}
              {receipt.interfaceVersion ?? receipt.revision.slice(0, 10)} ·{" "}
              {new Date(receipt.approvedAt).toLocaleDateString()}
            </span>
          </article>
        ))}
      </div>
    </section>
  );
}
