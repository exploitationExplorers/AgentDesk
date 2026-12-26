import { useEffect, useState, type ComponentType } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  TeamDetail,
  TeamPortalAccess,
  type TeamSession,
  type TeamPortalInput,
} from "@agentdesk/shared";
import { useTeamIdentities } from "../use-team-identities";
import { isTeamHost, teamRequest, TeamHttpError, readTeamIdentities } from "../team-api";
import type { TeamProjectView } from "../TeamProjectTabs";
import { ProjectGateway } from "./ProjectGateway";
import { PortalEntryForm } from "./PortalEntryForm";

type Mode = TeamPortalInput["mode"];
interface WorkspaceProps {
  identities: TeamSession[];
  initialView: TeamProjectView;
  change: (session?: TeamSession, tab?: TeamProjectView) => void;
  onPortalDenied?: () => void;
  portalEntry?: (mode: "setup" | "invite") => void;
}
const portal = (
  action: "restore" | "enter" | "leave",
  input?: TeamPortalInput,
  signal?: AbortSignal,
) =>
  teamRequest<unknown>("/auth/portal/" + action, undefined, input ?? {}, signal, {
    "X-Team-Portal": "1",
  });

type Props = { Workspace: ComponentType<WorkspaceProps> };
export function TeamEntry({ Workspace }: Props) {
  return isTeamHost() ? (
    <TeamPortalHost Workspace={Workspace} />
  ) : (
    <DesktopTeam Workspace={Workspace} />
  );
}
function DesktopTeam({ Workspace }: Props) {
  const { current, identities, view: initialView, change } = useTeamIdentities();
  // Remount across identities so drafts and approvals stay scoped.
  return (
    <Workspace
      key={`${current?.room.id}:${current?.member.id}`}
      {...{ identities, initialView, change }}
    />
  );
}

async function restoreLegacy(signal: AbortSignal) {
  const active: TeamSession[] = [];
  for (const session of readTeamIdentities()) {
    try {
      const { room, me } = TeamDetail.parse(
        await teamRequest<unknown>("/room", session.token, undefined, signal),
      );
      if (
        room.id === session.room.id &&
        me.id === session.member.id &&
        me.roomId === room.id &&
        !me.revoked
      )
        active.push({ room, member: me, token: session.token });
    } catch (error) {
      if (!(error instanceof TeamHttpError && [401, 403].includes(error.status))) throw error;
    }
  }
  return active;
}

function TeamPortalHost({ Workspace }: { Workspace: ComponentType<WorkspaceProps> }) {
  const { t } = useTranslation("team");
  const navigate = useNavigate();
  const search = useSearch({ from: "/team" });
  const client = useQueryClient();
  const [mode, setMode] = useState<Mode>(
    search.setup ? "setup" : search.invite ? "invite" : "login",
  );
  const [identities, setIdentities] = useState<TeamSession[]>([]);
  const [view, setView] = useState<TeamProjectView>("command");
  const [phase, setPhase] = useState<
    "restore" | "offline" | "ready" | "signingOut" | "retryLogout" | "denied"
  >("restore");
  const [inProject, setInProject] = useState(false);
  const current = identities[0];
  useEffect(() => {
    if (phase !== "restore") return;
    const controller = new AbortController();
    const finish = (list: TeamSession[]) => {
      if (controller.signal.aborted) return;
      setIdentities(list);
      setInProject(!!list.length && !search.setup && !search.invite);
      setPhase("ready");
    };
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
    void portal("restore", undefined, signal)
      .then(async (value) => {
        // Legacy users can still open their existing project. Never merge them with a login.
        const active =
          value === null ? await restoreLegacy(signal) : TeamPortalAccess.parse(value).sessions;
        if (value !== null && !active.length && !controller.signal.aborted) {
          setPhase("denied");
          return;
        }
        finish(active);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        if (e instanceof TeamHttpError && e.status === 401) finish([]);
        else setPhase("offline");
      });
    return () => controller.abort();
  }, [phase, search.invite, search.setup]);

  const clearLink = () => navigate({ to: "/team", search: {}, replace: true });
  const leave = async () => {
    setPhase("signingOut");
    setIdentities([]);
    setInProject(false);
    client.clear();
    try {
      await portal("leave", undefined, AbortSignal.timeout(12000));
      localStorage.removeItem("agentdesk.team.sessions");
      await clearLink();
      setMode("login");
      setPhase("ready");
    } catch {
      setPhase("retryLogout");
    }
  };
  const enter = async (input: TeamPortalInput) => {
    const result = TeamPortalAccess.parse(await portal("enter", input, AbortSignal.timeout(25000)));
    client.clear();
    await clearLink();
    setIdentities(result.sessions);
    setView("command");
    setInProject(result.sessions.length === 1);
    if (!result.sessions.length) setPhase("denied");
  };
  const change = (session?: TeamSession, tab: TeamProjectView = "command") => {
    if (!session) {
      void leave();
      return;
    }
    if (!identities.includes(session)) return;
    client.clear();
    setView(tab);
    setIdentities([session, ...identities.filter((s) => s !== session)]);
    setInProject(true);
  };
  if (phase === "ready" && current && inProject)
    return (
      <Workspace
        key={current.room.id + current.member.id}
        identities={identities}
        initialView={view}
        change={change}
        onPortalDenied={() => {
          client.clear();
          setIdentities([]);
          setInProject(false);
          setPhase("denied");
        }}
        portalEntry={(next) => {
          setMode(next);
          setInProject(false);
        }}
      />
    );
  return (
    <ProjectGateway
      title={t("gateway.title")}
      lead={t("gateway.lead")}
      kicker={t("gateway.kicker")}
    >
      {phase === "ready" ? (
        <>
          {current && (
            <div className="tq-switch">
              {identities.map((s) => (
                <button
                  key={s.member.id}
                  type="button"
                  onClick={() => {
                    void clearLink();
                    change(s);
                  }}
                >
                  {t("gateway.resume", { project: s.room.name, member: s.member.name })}
                </button>
              ))}
              <button type="button" onClick={() => void leave()}>
                {t("page.signOutSession")}
              </button>
            </div>
          )}
          <PortalEntryForm
            mode={mode}
            select={setMode}
            setup={search.setup}
            invite={search.invite}
            enter={enter}
          />
        </>
      ) : (
        <div className="tq-form">
          <p role="status">{t(`gateway.${phase}`)}</p>
          {phase === "offline" && (
            <button className="tq-link" onClick={() => setPhase("restore")}>
              {t("gateway.retry")}
            </button>
          )}
          {(phase === "retryLogout" || phase === "denied") && (
            <button className="tq-link" onClick={() => void leave()}>
              {t("page.signOutSession")}
            </button>
          )}
        </div>
      )}
    </ProjectGateway>
  );
}
