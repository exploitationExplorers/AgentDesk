import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { TeamSession } from "@agentdesk/shared";
import type { TeamProjectView } from "./TeamProjectTabs";
import { isTeamHost, readTeamIdentities, storeTeamSessions } from "./team-api";

export function useTeamIdentities() {
  const client = useQueryClient();
  const [identities, setIdentities] = useState(readTeamIdentities);
  const home = isTeamHost() ? "command" : "chat";
  const [view, setView] = useState<TeamProjectView>(home);
  const current = identities[0];
  const change = (next?: TeamSession, tab: TeamProjectView = home) => {
    const target = next ?? current;
    if (!target) return;
    const rest = readTeamIdentities().filter(
      (item) => item.room.id !== target.room.id || item.member.id !== target.member.id,
    );
    const updated = next ? [next, ...rest] : rest;
    storeTeamSessions(updated);
    if (current) {
      client.removeQueries({ queryKey: ["team", current.room.id] });
      client.removeQueries({ queryKey: ["team-mobile-devices", current.room.id] });
    }
    setView(tab);
    setIdentities(updated);
  };
  return { current, identities, view, change };
}
