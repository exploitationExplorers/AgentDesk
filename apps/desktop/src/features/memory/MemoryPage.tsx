import { Link } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { TeamWorkspace } from "../team/TeamPage";
import { isTeamHost } from "../team/team-api";
import { useTeamIdentities } from "../team/use-team-identities";
import { OrbitHeader } from "./OrbitHeader";
import { PersonalOrbit } from "./PersonalOrbit";
import { MemoryFinish } from "../team/memory-finish";
import type { Finish } from "../team/memory-planet";
import "./orbit.css";

export function MemoryPage() {
  const [team, choose] = useState(false);
  const [generation, reset] = useState(0);
  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (team && (!event.key || event.key === "agentdesk.team.sessions")) reset((g) => g + 1);
    };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [team]);
  return isTeamHost() ? null : <MemorySpace key={generation} team={team} choose={choose} />;
}

function MemorySpace({ team, choose }: { team: boolean; choose: (next: boolean) => void }) {
  const { t } = useTranslation("workbench");
  const [finish, setFinish] = useState<Finish>("silver");
  const [index, select] = useState(0);
  const { identities, change, current: session } = useTeamIdentities(index);
  return (
    <MemoryFinish.Provider value={finish}>
      <section className="orbit-space" data-finish={finish} data-testid="memory-space">
        <OrbitHeader
          setFinish={setFinish}
          team={team}
          choose={choose}
          title={t("navigation.memory")}
          personalLabel={t("orbit.personal")}
          teamLabel={t("orbit.team")}
        >
          {team && session && (
            <select
              className="orbit-project"
              aria-label={t("orbit.project")}
              value={index}
              onChange={(event) => select(event.target.selectedIndex)}
            >
              {identities.map(({ room, member }, i) => (
                <option key={i} value={i}>
                  {room.name} · {member.name}
                </option>
              ))}
            </select>
          )}
          {!team && (
            <Link className="orbit-project" to="/settings" search={{ tab: "memory" }}>
              {t("orbit.manage")}
            </Link>
          )}
        </OrbitHeader>
        {!team ? (
          <PersonalOrbit />
        ) : session ? (
          <TeamWorkspace
            memoryOnly
            key={JSON.stringify([index, session.room.id, session.member.id])}
            identities={[session, ...identities.filter((_, i) => i !== index)]}
            initialView="knowledge"
            change={(next, tab) => {
              change(next, tab);
              select(0);
            }}
          />
        ) : (
          <div className="orbit-mist">
            {t("orbit.none")}{" "}
            <Link to="/team" search={{}}>
              {t("orbit.open")}
            </Link>
          </div>
        )}
      </section>
    </MemoryFinish.Provider>
  );
}
