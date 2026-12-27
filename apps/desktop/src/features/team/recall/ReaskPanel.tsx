import type { ReactNode } from "react";
import { GlassSurface } from "@agentdesk/ui";
import { RefreshCw, Sparkles, X } from "lucide-react";

export function ReaskPanel(p: {
  title: string;
  agent: string;
  versions: string;
  notice: string;
  children: ReactNode;
  close: () => void;
  closeLabel: string;
}) {
  return (
    <GlassSurface className="reask-panel">
      <header className="reask-head">
        <div className="reask-title">
          <Sparkles size={16} aria-hidden />
          <h2 id="reask-title">{p.title}</h2>
        </div>
        <button
          type="button"
          className="reask-close"
          onClick={p.close}
          aria-label={p.closeLabel}
          title={p.closeLabel}
        >
          <X size={16} aria-hidden />
        </button>
      </header>
      <div className="reask-meta">
        <span className="reask-agent">{p.agent}</span>
        <span className="reask-ver">
          <RefreshCw size={12} aria-hidden />
          {p.versions}
        </span>
      </div>
      {p.notice && <p className="reask-notice">{p.notice}</p>}
      <div className="reask-body">{p.children}</div>
    </GlassSurface>
  );
}
