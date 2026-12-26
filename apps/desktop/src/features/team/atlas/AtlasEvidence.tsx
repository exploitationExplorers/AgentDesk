import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ShieldCheck, FileText, History, ChevronDown } from "lucide-react";
import { GlassSurface } from "@agentdesk/ui";
import type { AtlasSource, AtlasDecision, AtlasEnvironment, AtlasNode } from "@agentdesk/shared";

function Proof({
  title,
  version,
  excerpt,
  source,
  children,
}: {
  title: string;
  version: string;
  excerpt: string;
  source: string;
  children?: ReactNode;
}) {
  return (
    <GlassSurface className="ba-proof">
      <header className="ba-proof-hd">
        <ShieldCheck size={15} />
        <h4>{title}</h4>
        {version && <span className="ba-proof-v">{version}</span>}
      </header>
      <blockquote className="ba-proof-ex">{excerpt}</blockquote>
      <footer className="ba-proof-ft">
        <FileText size={13} />
        <span>{source}</span>
      </footer>
      {children}
    </GlassSurface>
  );
}

type Props = {
  node?: AtlasNode;
  sources: AtlasSource[];
  selected?: string;
  select: (id: string) => void;
  environment: AtlasEnvironment;
  manage: boolean;
  busy: boolean;
  decide: (input: AtlasDecision) => void;
};
export function AtlasEvidence({
  node,
  sources,
  selected,
  select,
  environment,
  manage,
  busy,
  decide,
}: Props) {
  const { t } = useTranslation("team");
  const [share, setShare] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const linked = sources.filter((s) => node?.references.some((r) => r.sourceId === s.id));
  const source =
    sources.find((s) => s.id === selected) ??
    linked.find((s) => s.conflicts.length) ??
    linked[0] ??
    sources[0];
  if (!source) return null;
  const current = source.versions.at(-1)!;
  const active = source.versions.find((v) => v.status === "approved");
  const pending = current.status === "pending";
  const act = (action: AtlasDecision["action"]) =>
    decide({
      environment,
      id: source.id,
      expectedRevision: source.revision,
      action,
      share: action === "approve" && share,
    });
  const title = node?.label ?? source.topic;
  const relevant = node?.kind !== "topic" ? node?.label : undefined;
  const versions = pending && active ? [current, active] : [current];
  if (!pending && active && current !== active) versions.unshift(active);
  return (
    <aside className="ba-evidence">
      <div className="ba-heading">
        <div>
          <small>{t("graph.evidence")}</small>
          <h2>{title}</h2>
        </div>
        <ShieldCheck size={22} />
      </div>
      <label className="ba-pick">
        <select
          value={source.id}
          aria-label={t("graph.source")}
          onChange={(e) => select(e.target.value)}
        >
          {sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.source}
              {s.versions.at(-1)?.status === "pending" ? " •" : ""}
            </option>
          ))}
        </select>
        <ChevronDown size={15} />
      </label>
      {source.conflicts.length > 0 && (
        <div className="ba-alert">
          {t("graph.conflict")} · {source.conflicts.join(" / ")}
        </div>
      )}
      <div className="ba-cards">
        {versions.map((v) => {
          const index = v.facts.findIndex(
            (f) => f.label === relevant || (!relevant && source.conflicts.includes(f.label)),
          );
          const focus = v.facts[Math.max(index, 0)]!;
          const missing = !!relevant && index < 0;
          return (
            <Proof
              key={v.version}
              title={t(`graph.${v.status}`)}
              version={"v" + v.version}
              source={
                source.source +
                " · " +
                (missing ? "—" : focus.location) +
                (v.commit ? " · " + v.commit.slice(0, 8) : "")
              }
              excerpt={missing ? t("graph.absent") : focus.quote}
            >
              {v.facts.length > 1 && (
                <details>
                  <summary>{t("graph.allFacts", { count: v.facts.length })}</summary>
                  {v.facts.map((f, i) => (
                    <p key={i}>
                      <small>{f.location}</small> {f.quote}
                    </p>
                  ))}
                </details>
              )}
              {v.shared && v.status === "approved" && <small>{t("graph.shared")}</small>}
            </Proof>
          );
        })}
      </div>
      {relevant &&
        linked
          .filter((s) => s.id !== source.id)
          .map((other) => {
            const v = other.versions.find((v) => v.status === "approved");
            const fact = v?.facts.find((f) => f.label === relevant && f.kind === node?.kind);
            return v && fact ? (
              <Proof
                key={other.id}
                title={t("graph.related")}
                source={other.source + " · " + fact.location}
                excerpt={fact.quote}
                version={"v" + v.version}
              />
            ) : null;
          })}
      {linked.length > 1 && (
        <div className="ba-related">
          {t("graph.related")}
          {linked
            .filter((s) => s.id !== source.id)
            .map((s) => (
              <button key={s.id} onClick={() => select(s.id)}>
                {s.source}
              </button>
            ))}
        </div>
      )}
      {manage && (
        <div className="ba-actions">
          {pending && (
            <>
              {environment === "test" && source.format === "markdown" && (
                <label>
                  <input
                    type="checkbox"
                    checked={share}
                    onChange={(e) => setShare(e.target.checked)}
                  />
                  {t("graph.consent")}
                </label>
              )}
              <div>
                <button disabled={busy} className="ba-primary" onClick={() => act("approve")}>
                  {t("graph.approve")}
                </button>
                <button disabled={busy} onClick={() => act("reject")}>
                  {t("graph.reject")}
                </button>
              </div>
            </>
          )}
          {active && (
            <button
              disabled={busy}
              className="ba-withdraw"
              onClick={() => (confirm ? act("withdraw") : setConfirm(true))}
            >
              {confirm ? t("graph.confirm") : t("graph.withdraw", { version: active.version })}
            </button>
          )}
        </div>
      )}
      <details className="ba-history">
        <summary>
          <History size={14} />
          {t("graph.history")}
        </summary>
        {[...source.versions].reverse().map((v) => (
          <details key={v.version}>
            <summary>
              {"v" + v.version} · {t(`graph.${v.status}`)} ·{" "}
              {new Date(v.createdAt).toLocaleDateString()}
            </summary>
            {v.facts.map((f, i) => (
              <p key={i}>
                {f.location} · {f.quote}
              </p>
            ))}
          </details>
        ))}
      </details>
    </aside>
  );
}
