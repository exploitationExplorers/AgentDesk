import { useEffect, useId, useRef } from "react";
import { mountOrbit } from "./team-orbit-canvas";
import "./team-orbit.css";

export function TeamOrbit({
  view,
  night,
}: {
  view: "chat" | "knowledge" | "tasks";
  night: boolean;
}) {
  const id = useId();
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) return mountOrbit(ref.current, view, night);
  }, [view, night]);
  return (
    <div aria-hidden="true" className="team-orbit" data-view={view}>
      <canvas ref={ref} />
      <div className="orbit-stage">
        <svg className="orbit-rings" viewBox="0 0 240 108" fill="none">
          <defs>
            <linearGradient id={id} x2="1" y2=".35">
              <stop stopColor="var(--sky)" />
              <stop offset=".5" stopColor="white" />
              <stop offset="1" stopColor="var(--ion)" />
            </linearGradient>
          </defs>
          <g stroke={`url(#${id})`}>
            <ellipse
              cx="120"
              cy="54"
              rx="108"
              ry="25"
              transform="rotate(-15 120 54)"
              strokeWidth="1.5"
            />
            <path
              d="M35 40a86 22 9 1 0 170 28 86 22 9 1 0-170-28"
              strokeDasharray="3 4"
              strokeWidth="1.25"
            />
          </g>
          <g stroke="white" strokeWidth="1.5">
            <circle cx="192" cy="16" r="5" fill="var(--ion)" />
            <circle cx="44" cy="92" r="4" fill="var(--sky)" />
          </g>
          <g fill="#dff" stroke="var(--ion)" strokeWidth="5" strokeOpacity=".3">
            <circle cx="35" cy="40" r="2" />
            <circle cx="205" cy="68" r="2" />
          </g>
          <path
            fill="var(--ion)"
            opacity=".62"
            d="M26 17q0 5 5 5-5 0-5 5 0-5-5-5 5 0 5-5M214 83l2 3-2 3-2-3"
          />
          <path d="M53 14Q54 24 63 25Q54 26 53 36Q52 26 43 25Q52 24 53 14" fill="white" />
        </svg>
        <img className="orbit-pilot" src="/agentdesk.svg#pilot" alt="" />
      </div>
    </div>
  );
}
