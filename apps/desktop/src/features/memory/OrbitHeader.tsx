import type { ReactNode } from "react";
import { Orbit, User, Users } from "lucide-react";
import { Button } from "@agentdesk/ui";

export interface OrbitHeaderProps {
  team: boolean;
  choose: (team: boolean) => void;
  title: string;
  personalLabel: string;
  teamLabel: string;
  children?: ReactNode;
}

export function OrbitHeader({
  team,
  choose,
  title,
  personalLabel,
  teamLabel,
  children,
}: OrbitHeaderProps) {
  return (
    <header className="orbit-head">
      <div className="orbit-brand">
        <Orbit size={18} aria-hidden="true" />
        <h1>{title}</h1>
      </div>
      <div className="orbit-switch" role="group" aria-label={title}>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-pressed={!team}
          onClick={() => choose(false)}
        >
          <User size={14} aria-hidden="true" />
          <span>{personalLabel}</span>
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-pressed={team}
          onClick={() => choose(true)}
        >
          <Users size={14} aria-hidden="true" />
          <span>{teamLabel}</span>
        </Button>
      </div>
      <div className="orbit-slot">{children}</div>
    </header>
  );
}
