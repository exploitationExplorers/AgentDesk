import type { ReactNode } from "react";
import { History, Sparkles } from "lucide-react";

export function ReaskDiff(p: { before: string; after: string; left: ReactNode; right: ReactNode }) {
  return (
    <section className="reask-diff">
      <article className="reask-diff-col is-before" data-side="before">
        <header className="reask-diff-head">
          <History size={14} aria-hidden />
          <h3 className="reask-diff-title">{p.before}</h3>
        </header>
        <div className="reask-diff-body">{p.left}</div>
      </article>
      <article className="reask-diff-col is-after" data-side="after">
        <header className="reask-diff-head">
          <Sparkles size={14} aria-hidden />
          <h3 className="reask-diff-title">{p.after}</h3>
        </header>
        <div className="reask-diff-body">{p.right}</div>
      </article>
    </section>
  );
}
