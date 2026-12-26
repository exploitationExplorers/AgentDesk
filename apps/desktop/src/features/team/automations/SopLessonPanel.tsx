import type { ReactNode } from "react";

export function SopLessonPanel(p: {
  title: string;
  summary: string;
  status: string;
  children: ReactNode;
}) {
  return (
    <section className="sop-lesson">
      <header className="sop-lesson-head">
        <svg className="sop-lesson-orbit" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <ellipse
            cx="12"
            cy="12"
            rx="9"
            ry="4"
            transform="rotate(-28 12 12)"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <circle cx="12" cy="12" r="2.2" />
          <circle cx="19.9" cy="7.8" r="1.4" />
        </svg>
        <div className="sop-lesson-meta">
          <h2 className="sop-lesson-title">{p.title}</h2>
          <p className="sop-lesson-summary">{p.summary}</p>
        </div>
        <span className="sop-lesson-status">{p.status}</span>
      </header>
      <div className="sop-lesson-body">{p.children}</div>
    </section>
  );
}
