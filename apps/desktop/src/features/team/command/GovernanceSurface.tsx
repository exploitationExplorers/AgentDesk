import type { ReactNode } from "react";
import { Orbit } from "lucide-react";
import "./governance-surface.css";

interface Props {
  heading: string;
  stats: ReactNode;
  queue: ReactNode;
  detail: ReactNode;
}

export function GovernanceSurface({ heading, stats, queue, detail }: Props) {
  return (
    <section className="gov-surface">
      <header className="gov-band">
        <span className="gov-orbit">
          <Orbit size={22} aria-hidden />
        </span>
        <h3>{heading}</h3>
        <div>{stats}</div>
      </header>
      <div className="gov-workspace">
        <div className="gov-queue">{queue}</div>
        <div className="gov-detail">{detail}</div>
      </div>
    </section>
  );
}
