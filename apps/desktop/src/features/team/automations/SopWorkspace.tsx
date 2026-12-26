import type { ReactNode } from "react";
import { BookOpen } from "lucide-react";

export function SopWorkspace(p: {
  title: string;
  subtitle: string;
  badge: string;
  library: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="p47-board">
      <header className="p47-board-bar">
        <span className="p47-board-ico">
          <BookOpen size={15} />
        </span>
        <div className="p47-board-hd">
          <h1>
            {p.title}
            <span className="p47-board-tag">{p.badge}</span>
          </h1>
          <p className="p47-board-sub">{p.subtitle}</p>
        </div>
        {p.action && <div className="p47-board-act">{p.action}</div>}
      </header>
      <div className="p47-board-grid">
        <aside className="p47-board-lib">{p.library}</aside>
        <main className="p47-board-main">{p.children}</main>
      </div>
    </section>
  );
}
