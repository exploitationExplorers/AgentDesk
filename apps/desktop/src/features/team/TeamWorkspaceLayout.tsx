import type { ReactNode, MouseEventHandler } from "react";
import type { TeamDetail, TeamSession } from "@agentdesk/shared";
import { TeamStudio } from "./TeamStudio";
import { TeamNavigationHeader } from "./TeamRoomHeader";
import { TeamProjectNavigation } from "./TeamProjectNavigation";
import type { TeamProjectView } from "./TeamProjectTabs";

export interface LayoutProps {
  session?: TeamSession;
  sessions: TeamSession[];
  data?: TeamDetail;
  switcher: ReactNode;
  tab: TeamProjectView;
  focused: boolean;
  canManageKnowledge: boolean;
  navigate: (tab: TeamProjectView) => void;
  onSelect: (session: TeamSession) => void;
  onCreate: MouseEventHandler<HTMLButtonElement>;
  onJoin: () => void;
  onShare: (kind: "invite" | "pair") => void;
  onAgents: () => void;
  children: ReactNode;
}
export function isStudioTab(tab: TeamProjectView) {
  return tab === "chat" || tab === "knowledge" || tab === "tasks";
}
export function TeamWorkspaceLayout({ focused, children, ...props }: LayoutProps) {
  const { session, sessions, data, tab, switcher, onSelect, navigate, onCreate, onJoin } = props;
  if (session && isStudioTab(tab))
    return (
      <TeamStudio {...props} tab={tab} session={session}>
        {children}
      </TeamStudio>
    );
  return (
    <>
      {!focused && (
        <TeamNavigationHeader
          switcher={switcher}
          name={data?.me.name}
          onMembers={() => navigate("members")}
        />
      )}
      <div className={focused ? "flex min-h-0 flex-1 flex-col" : "cc-workspace team-workspace"}>
        {!focused && (
          <TeamProjectNavigation
            sessions={sessions}
            selectedRoomId={session?.room.id ?? ""}
            onSelectRoom={(id) => {
              const next = sessions.find((item) => item.room.id === id);
              if (next) onSelect(next);
            }}
            onOpenDiscussion={() => navigate("chat")}
            onOpenTasks={() => navigate("tasks")}
            onCreate={onCreate}
            onJoin={onJoin}
          />
        )}
        <main
          className={focused ? "team-main flex-1 bg-[#0b0c12] text-white" : "cc-main team-main"}
        >
          {children}
        </main>
      </div>
    </>
  );
}
