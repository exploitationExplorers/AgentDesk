import type { ReactNode } from "react";
import { GlassSurface } from "@agentdesk/ui";
import { AlertTriangle, Check, Orbit, Sparkles } from "lucide-react";

export function SopChatCard(p: {
  title: string;
  status: string;
  steps: string[];
  done: number;
  blocked: boolean;
  children: ReactNode;
}) {
  const StatusIcon = p.blocked ? AlertTriangle : Orbit;
  return (
    <GlassSurface className={p.blocked ? "sop-orbit sop-orbit-blk" : "sop-orbit"}>
      <header className="sop-orbit-hd">
        <i className="sop-orbit-ico">
          <Sparkles size={14} />
        </i>
        <h3 className="sop-orbit-ttl">{p.title}</h3>
        <span className="sop-orbit-st">
          <StatusIcon size={13} />
          {p.status}
        </span>
      </header>
      <ol className="sop-orbit-bar">
        {p.steps.slice(0, 3).map((s, i) => {
          const state = i < p.done ? "done" : i > p.done ? "todo" : p.blocked ? "blk" : "now";
          return (
            <li
              key={s}
              data-done={i < p.done}
              aria-current={state === "now" ? "step" : undefined}
              className={`sop-orbit-${state}`}
            >
              <i className="sop-orbit-orb">
                {state === "done" ? (
                  <Check size={12} />
                ) : (
                  state === "blk" && <StatusIcon size={12} />
                )}
              </i>
              <span className="sop-orbit-lbl">{s}</span>
            </li>
          );
        })}
      </ol>
      <footer className="sop-orbit-act">{p.children}</footer>
    </GlassSurface>
  );
}
