import type { ReactNode } from "react";
import { GlassSurface } from "@agentdesk/ui";
import { OrbitCanvas } from "../command/OrbitCanvas";
import "./gateway.css";

export const ProjectGateway = ({
  title,
  lead,
  kicker,
  children,
}: {
  title: string;
  lead?: string;
  kicker?: string;
  children: ReactNode;
}) => (
  <main className="tq-gateway">
    <svg className="tq-satellite" viewBox="-310 -310 400 400" aria-hidden="true">
      <defs>
        <radialGradient id="tq-orb" cx=".24" cy=".18" r=".68">
          <stop stopColor="#22d3ee" />
          <stop offset=".48" stopColor="#0c4a6e" />
          <stop offset="1" stopColor="#082f49" />
        </radialGradient>
        <linearGradient id="tq-ring">
          <stop stopColor="#67e8f9" />
          <stop offset="1" stopColor="#67e8f9" stopOpacity="0" />
        </linearGradient>
      </defs>
      <circle r="140" fill="url(#tq-orb)" />
      <g transform="rotate(-24)" fill="none" stroke="url(#tq-ring)">
        <ellipse rx="220" ry="68" strokeWidth="1.5" />
        <ellipse rx="185" ry="52" opacity=".5" />
      </g>
      <circle cx="-169" cy="26" r="3" fill="#67E8F9" className="motion-safe:animate-pulse" />
    </svg>
    <div className="tq-hero">
      <img className="tq-logo" src="/agentdesk.svg" alt="" />
      {kicker && <p className="tq-kicker">{kicker}</p>}
      <h1 className="tq-title">{title}</h1>
      {lead && <p className="tq-lead">{lead}</p>}
      <div className="tq-orbit">
        <OrbitCanvas scale={1.9} />
      </div>
    </div>
    <GlassSurface className="tq-panel">{children}</GlassSurface>
  </main>
);
