import { Check, Sparkles, XCircle } from "lucide-react";
import { GlassSurface } from "@agentdesk/ui";

export function ReviewBar(p: {
  title: string;
  hint: string;
  yes: string;
  no: string;
  reason: string;
  choices: { value: string; label: string }[];
  value: string;
  busy: boolean;
  change: (s: string) => void;
  submit: (ok: boolean) => void;
}) {
  return (
    <GlassSurface className="review-bar">
      <div className="review-head" aria-busy={p.busy}>
        <Sparkles size={16} aria-hidden />
        <div>
          <strong>{p.title}</strong>
          <p>{p.hint}</p>
        </div>
      </div>
      <div className="review-actions">
        <button
          type="button"
          className="review-yes"
          disabled={p.busy}
          onClick={() => p.submit(true)}
        >
          <Check size={15} aria-hidden />
          {p.yes}
        </button>
        <select
          aria-label={p.reason}
          value={p.value}
          disabled={p.busy}
          onChange={(e) => p.change(e.target.value)}
        >
          <option value="">{p.reason}</option>
          {p.choices.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="review-no"
          disabled={p.busy || !p.value.trim()}
          onClick={() => p.submit(false)}
        >
          <XCircle size={15} aria-hidden />
          {p.no}
        </button>
      </div>
    </GlassSurface>
  );
}
