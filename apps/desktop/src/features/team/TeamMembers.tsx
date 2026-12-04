import type { TeamDetail, TeamRepositoryInput } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";
import { isTeamHost } from "./team-api";
import { isTeamWorkerOnline } from "./team-task-display";
import { TeamMobileDevices } from "./TeamMobileDevices";
import { TeamRepositories } from "./TeamRepositories";

interface TeamMembersProps {
  data: TeamDetail;
  sessionToken: string;
  busy: boolean;
  onRevokeAgent: (memberId: string) => void;
  onRemoveMember: (memberId: string) => void;
  onRevokeInvites: () => void;
  onLeave: () => void;
  onAddRepository: (input: TeamRepositoryInput) => Promise<void>;
}

export function TeamMembers({
  data,
  sessionToken,
  busy,
  onRevokeAgent,
  onRemoveMember,
  onRevokeInvites,
  onLeave,
  onAddRepository,
}: TeamMembersProps) {
  const { t, i18n } = useTranslation("team");
  const owner = data.me.role === "owner";
  return (
    <section className="team-members">
      {isTeamHost() && window.location.protocol === "https:" && (
        <TeamMobileDevices
          key={sessionToken}
          roomId={data.room.id}
          memberId={data.me.id}
          token={sessionToken}
        />
      )}
      <p className="team-muted">{t("page.membersDescription")}</p>
      {data.members.map((member) => (
        <article key={member.id}>
          <div>
            <b>
              {member.name}
              {member.role === "owner" ? t("page.ownerSuffix") : ""}
            </b>
            <p>
              {member.revoked
                ? t("page.permissionRevoked")
                : (member.executor ?? t("page.notPairedAgent"))}{" "}
              {member.connectedAt
                ? `· ${t("page.recentConnection", { date: new Date(member.connectedAt).toLocaleString(i18n.language) })}`
                : ""}
            </p>
            {member.connectedAt && !member.revoked ? (
              <p className="team-muted">
                {isTeamWorkerOnline(member) ? t("page.workerOnline") : t("page.workerOffline")}
              </p>
            ) : null}
          </div>
          {!member.revoked && (owner || member.id === data.me.id) ? (
            <div>
              <button
                disabled={busy}
                onClick={() => {
                  if (confirm(t("page.revokeAgentConfirm", { name: member.name })))
                    onRevokeAgent(member.id);
                }}
              >
                {t("page.revokeAgent")}
              </button>
              {owner && member.role !== "owner" ? (
                <button
                  disabled={busy}
                  onClick={() => {
                    if (confirm(t("page.removeMemberConfirm", { name: member.name })))
                      onRemoveMember(member.id);
                  }}
                >
                  {t("page.removeMember")}
                </button>
              ) : null}
            </div>
          ) : null}
        </article>
      ))}
      {owner ? (
        <button
          className="cc-text-button"
          disabled={busy}
          onClick={() => {
            if (confirm(t("page.revokeInvitesConfirm"))) onRevokeInvites();
          }}
        >
          {t("page.revokeInvites")}
        </button>
      ) : null}
      <button className="cc-text-button" onClick={onLeave}>
        {t("page.leaveSession")}
      </button>
      <TeamRepositories
        key={data.room.id}
        room={data.room}
        owner={owner}
        addRepository={onAddRepository}
      />
    </section>
  );
}
