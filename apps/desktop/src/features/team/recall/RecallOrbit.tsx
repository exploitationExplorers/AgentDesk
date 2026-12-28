import { useId, type ReactNode } from "react";
import { GlassSurface } from "@agentdesk/ui";

export function RecallOrbit(p: {
  title: string;
  subtitle: string;
  filters?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <GlassSurface className="recall-orbit">
      <header className="recall-orbit-heading">
        <svg width={48} height={48} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <defs>
            <radialGradient id={id} cx=".35" cy=".3" r=".7">
              <stop offset="0" stopColor="#a5f3fc" />
              <stop offset="1" stopColor="#0284c7" />
            </radialGradient>
          </defs>
          <ellipse
            cx="24"
            cy="24"
            rx="21"
            ry="8"
            transform="rotate(-24 24 24)"
            stroke="#38bdf8"
            opacity=".6"
            strokeWidth="1.5"
          />
          <circle cx="24" cy="24" r="10" fill={`url(#${id})`} opacity=".92" />
          <ellipse
            cx="24"
            cy="24"
            rx="19"
            ry="7"
            transform="rotate(28 24 24)"
            stroke="#22d3ee"
            opacity=".85"
            strokeWidth="1.5"
          />
          <circle cx="43" cy="15.5" r="2" fill="#67e8f9" />
          <circle cx="8" cy="19.6" r="1.6" fill="#38bdf8" />
        </svg>
        <div>
          <h4>{p.title}</h4>
          <p>{p.subtitle}</p>
        </div>
      </header>
      {p.filters}
      <div className="recall-records">{p.children}</div>
    </GlassSurface>
  );
}
