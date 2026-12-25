import { GlassTabMenu } from "@agentdesk/ui";
import { Search, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

interface Group<T> {
  name: string;
  matches: (item: T) => boolean;
}
export function useTeamCollection<T>(items: T[], groups: Group<T>[], search: (item: T) => string) {
  const { t } = useTranslation("team");
  const [index, select] = useState(0);
  const [query, setQuery] = useState("");
  const key = query.trim().toLowerCase();
  const matches = key ? items.filter((item) => search(item).toLowerCase().includes(key)) : items;
  const options = [{ name: t("connect.all"), matches: () => true }, ...groups];
  const filtered = matches.filter(options[index]?.matches ?? (() => true));
  const filters = (
    <GlassTabMenu
      className="studio-filters"
      value={String(index)}
      onChange={(value) => select(Number(value))}
      options={options.map(({ name, matches: include }, i) => ({
        value: String(i),
        label: (
          <>
            {name}
            <span>{matches.filter(include).length}</span>
          </>
        ),
      }))}
    />
  );
  return { filtered, filters, query, setQuery };
}

export function TeamCollectionHeader({
  title,
  searchLabel,
  query,
  setQuery,
  children,
}: {
  title: string;
  searchLabel: string;
  query: string;
  setQuery: (value: string) => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation("team");
  return (
    <header className="studio-collection-head flex flex-wrap items-center justify-between gap-3">
      <h2 className="mr-auto border-l-4 border-brand pl-3 text-lg font-semibold">{title}</h2>
      <label className="flex items-center gap-2 rounded-full border border-border bg-surface px-3 text-sm text-muted">
        <Search size={15} />
        <input
          type="search"
          aria-label={searchLabel}
          placeholder={searchLabel}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          maxLength={120}
          className="min-w-0 flex-1 bg-transparent py-2 text-fg"
        />
        {query && (
          <button type="button" aria-label={t("connect.clear")} onClick={() => setQuery("")}>
            <X size={14} />
          </button>
        )}
      </label>
      {children}
    </header>
  );
}
