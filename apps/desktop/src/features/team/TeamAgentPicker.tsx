import { GlassTabMenu } from "@agentdesk/ui";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plug, Search, ChevronDown, X } from "lucide-react";
import { searchTeamAgents, type TeamAgentOption } from "@agentdesk/shared";
import { TeamHostIllustration } from "./TeamHostIllustration";
import { TeamProviderIcon } from "./TeamProviderIcon";

type Host = TeamAgentOption["host"];
type Select = (row: TeamAgentOption) => void;

function ProviderPane({
  remote,
  rows,
  expanded,
  onExpand,
  onSelect,
  searching,
}: {
  remote: boolean;
  rows: TeamAgentOption[];
  expanded: boolean;
  onExpand: () => void;
  onSelect: Select;
  searching: boolean;
}) {
  const { t } = useTranslation("team");
  const next = useRef<HTMLButtonElement>(null);
  const visible = expanded || searching ? rows : rows.slice(0, 8);
  const host = remote ? "cloud" : "local";
  const title = t(remote ? "sharing.cloud" : "sharing.local");
  return (
    <section aria-label={title} className={`ap-pane ${host}`}>
      <TeamHostIllustration remote={remote} />
      <h3>{title}</h3>
      <p>{t(remote ? "connect.cloudIntro" : "connect.localIntro")}</p>
      <div className="ap-list">
        {visible.map((row, index) => (
          <button
            key={row.id}
            ref={index === 8 ? next : undefined}
            type="button"
            aria-label={row.name}
            onClick={() => onSelect(row)}
            className="ap-brand"
          >
            <TeamProviderIcon row={row} />
            <span>{row.name}</span>
          </button>
        ))}
        {!expanded && !searching && rows.length > 8 && (
          <button
            type="button"
            aria-expanded={false}
            onClick={() => {
              onExpand();
              requestAnimationFrame(() => next.current?.focus());
            }}
            className="ap-more"
            aria-label={t("connect.more", { count: rows.length - 8 })}
          >
            {t("connect.expand")}
            <ChevronDown size={15} aria-hidden="true" />
          </button>
        )}
        {(expanded || searching) && (
          <button
            type="button"
            className="ap-more"
            onClick={() =>
              onSelect({ host, id: "custom-" + host, name: t("sharing.custom"), mode: "bridge" })
            }
          >
            <Plug size={16} aria-hidden="true" />
            {t("sharing.other")}
          </button>
        )}
      </div>
    </section>
  );
}

export function TeamAgentPicker({ onSelect }: { onSelect: Select }) {
  const { t, i18n } = useTranslation("team");
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<Host>("local");
  const [expanded, setExpanded] = useState({ local: false, cloud: false });
  const rows = searchTeamAgents(query).map((row) => {
    if (!i18n.language.startsWith("zh")) return row;
    const name =
      row.id === "doubao-work"
        ? t("connect.doubao")
        : row.id === "lingguang"
          ? t("connect.lingguang")
          : row.id === "qwen-go"
            ? t("connect.qwen")
            : row.name;
    return { ...row, name };
  });
  const searching = Boolean(query.trim());
  const hosts = ["local", "cloud"] as const;
  return (
    <div className="ap-picker">
      <div className="ap-search" data-open={!!query}>
        <Search size={16} aria-hidden="true" className="shrink-0 text-muted" />
        <input
          type="search"
          aria-label={t("connect.search")}
          placeholder={t("connect.search")}
          value={query}
          maxLength={80}
          onChange={(event) => setQuery(event.currentTarget.value)}
          className="min-w-0 flex-1 bg-transparent py-2.5 text-sm outline-none"
        />
        {query && (
          <button type="button" onClick={() => setQuery("")} aria-label={t("connect.clear")}>
            <X size={16} />
          </button>
        )}
      </div>
      {searching ? (
        <p className="text-center text-xs text-muted" role="status">
          {t("connect.results", { count: rows.length })}
        </p>
      ) : (
        <GlassTabMenu<Host>
          className="ap-tabs w-full sm:hidden"
          value={active}
          onChange={setActive}
          label={t("page.connectAgent")}
          options={hosts.map((host) => ({
            value: host,
            label: t(host === "cloud" ? "connect.cloud" : "connect.local"),
          }))}
        />
      )}
      <div className="ap-grid">
        {hosts.map((host) => {
          const items = rows.filter((row) => row.host === host);
          if (searching && rows.length && !items.length) return null;
          return (
            <div
              key={host}
              className={`min-w-0 ${!searching && active !== host ? "hidden sm:block" : ""} ${searching && items.length === rows.length && rows.length ? "sm:col-span-2 sm:mx-auto sm:w-full sm:max-w-md" : ""}`}
            >
              <ProviderPane
                remote={host === "cloud"}
                rows={items}
                onSelect={onSelect}
                expanded={expanded[host]}
                searching={searching}
                onExpand={() => setExpanded({ ...expanded, [host]: true })}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
