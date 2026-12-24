import { useTranslation } from "react-i18next";
import type { TeamDetail, TeamMessage, TeamSession, TeamTaskInput } from "@agentdesk/shared";
import { TeamJoinDialog } from "./TeamJoinDialog";
import { TeamModal } from "./TeamModal";
import { TeamProjectCreationDialog } from "./TeamProjectCreationDialog";
import { TeamShareDialog, type TeamShare } from "./TeamShareDialog";
import { TeamTaskForm } from "./TeamTaskForm";
import { TeamTaskPlanEditor } from "./TeamTaskPlanEditor";

export type TeamWorkspaceModalKind = "create" | "join" | "task" | "plan" | "share" | null;

export function TeamWorkspaceModals({
  modal,
  close,
  sessions,
  data,
  session,
  taskSource,
  invite,
  setupCode,
  shared,
  clearShared,
  onSaveSession,
  onSelectSession,
  returnFocus,
  onPlanConfirmed,
  saveTask,
  taskBusy,
  taskError,
}: {
  modal: TeamWorkspaceModalKind;
  close: () => void;
  sessions: TeamSession[];
  data?: TeamDetail;
  session?: TeamSession;
  taskSource?: TeamMessage;
  invite?: string;
  setupCode?: string;
  shared?: TeamShare;
  clearShared: () => void;
  onSaveSession: (value: TeamSession) => Promise<void>;
  onSelectSession: (value: TeamSession) => void;
  returnFocus: () => void;
  onPlanConfirmed: () => void;
  saveTask: (input: TeamTaskInput) => void;
  taskBusy: boolean;
  taskError: unknown;
}) {
  const { t } = useTranslation("team");
  return (
    <>
      {modal === "create" ? (
        <TeamProjectCreationDialog
          setupCode={setupCode}
          existingSessions={sessions}
          onCreated={onSaveSession}
          onOpenExisting={onSelectSession}
          onClose={close}
          returnFocus={returnFocus}
        />
      ) : null}
      {modal === "join" && (
        <TeamJoinDialog invite={invite} onJoined={onSaveSession} onClose={close} />
      )}
      {modal === "plan" && data && session && taskSource && (
        <TeamModal title={t("dialogs.taskPlan")} close={close}>
          <TeamTaskPlanEditor
            team={data}
            token={session.token}
            source={taskSource}
            onConfirmed={onPlanConfirmed}
          />
        </TeamModal>
      )}
      {modal === "task" && data ? (
        <TeamModal title={t("dialogs.assignTask")} close={close}>
          <TeamTaskForm
            sourceMessage={taskSource}
            detail={data}
            save={saveTask}
            busy={taskBusy}
            error={taskError}
          />
        </TeamModal>
      ) : null}
      {modal === "share" &&
      shared &&
      session &&
      data &&
      data.room.id === shared.roomId &&
      data.me.id === shared.memberId &&
      session.room.id === shared.roomId &&
      session.member.id === shared.memberId ? (
        <TeamShareDialog
          shared={shared}
          token={session.token}
          data={data}
          onClose={() => {
            clearShared();
            close();
          }}
        />
      ) : null}
    </>
  );
}
