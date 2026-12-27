import { ArrowUpRight, Bot } from "lucide-react";

export function RecallSignal(p: {
  agent: string;
  version: string;
  stamp: string;
  status: string;
  detail: string;
  stale: boolean;
  action: string;
  open?: () => void;
}) {
  return (
    <article className="recall-signal" data-stale={p.stale ? "true" : "false"}>
      <span className="recall-signal-icon" aria-hidden="true">
        <Bot size={16} strokeWidth={1.8} />
      </span>
      <div className="recall-signal-body">
        <div className="recall-signal-meta">
          <span className="recall-signal-agent">{p.agent}</span>
          <span className="recall-signal-version">{p.version}</span>
          <time className="recall-signal-stamp">{p.stamp}</time>
        </div>
        <p className="recall-signal-detail">{p.detail}</p>
      </div>
      <div className="recall-signal-side">
        <span className="recall-signal-status">{p.status}</span>
        {p.open && (
          <button
            type="button"
            className="recall-signal-action"
            onClick={p.open}
            aria-label={p.action}
            title={p.action}
          >
            <ArrowUpRight size={15} strokeWidth={1.8} aria-hidden="true" />
          </button>
        )}
      </div>
    </article>
  );
}
