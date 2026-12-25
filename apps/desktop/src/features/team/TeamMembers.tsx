import { teamChatListening } from "@agentdesk/shared";
import type { TeamDetail, TeamRepositoryInput } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";
import { isTeamHost } from "./team-api";
import { isTeamWorkerOnline } from "./team-task-display";
import { TeamMobileDevices } from "./TeamMobileDevices";
import { TeamRecallControl } from "./TeamRecallControl";
import { useTeamRecall } from "./use-team-recall";
import { TeamRepositories } from "./TeamRepositories";

interface TeamMembersProps {
  data: TeamDetail;
  sessionToken: string;
  busy: boolean;
  onRevokeAgent: (memberId: string) => void;
  onRevokeConnection: (connectionId: string) => void;
  onRemoveMember: (memberId: string) => void;
  onRevokeInvites: () => void;
  onLeave: () => void;
  onAddRepository: (input: TeamRepositoryInput) => Promise<void>;
}

const connectionHeartbeatTimeoutMs = 15_000;

function isRecentHeartbeat(seenAt?: string): boolean {
  return !!seenAt && Date.now() - Date.parse(seenAt) < connectionHeartbeatTimeoutMs;
}

export function TeamMembers({
  data,
  sessionToken,
  busy,
  onRevokeAgent,
  onRevokeConnection,
  onRemoveMember,
  onRevokeInvites,
  onLeave,
  onAddRepository,
}: TeamMembersProps) {
  const { t, i18n } = useTranslation("team");
  const owner = data.me.role === "owner";
  const recall = useTeamRecall(data, sessionToken);
  const { t: projectText } = useTranslation("projects");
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
      {owner && recall.failed && (
        <p role="alert" className="text-xs text-danger">
          {projectText("knowledge.recall.error")}
        </p>
      )}
      {data.members.map((member) => {
        const connections = member.connections ?? [];
        const canManage = !member.revoked && (owner || member.id === data.me.id);
        return (
          <article key={member.id} className="max-sm:flex-col">
            <div className="min-w-0 flex-1 max-sm:w-full">
              <b>
                {member.name}
                {member.role === "owner" ? t("page.ownerSuffix") : ""}
              </b>
              <p>
                {member.revoked
                  ? t("page.permissionRevoked")
                  : connections.length > 0
                    ? t("page.connectedAgentsCount", { count: connections.length })
                    : (member.executor ?? t("page.notPairedAgent"))}{" "}
                {member.connectedAt
                  ? `· ${t("page.recentConnection", { date: new Date(member.connectedAt).toLocaleString(i18n.language) })}`
                  : ""}
              </p>
              {member.connectedAt && !member.revoked && connections.length === 0 ? (
                <p className="team-muted">
                  {isTeamWorkerOnline(member) ? t("page.workerOnline") : t("page.workerOffline")}
                </p>
              ) : null}
              {!member.revoked && connections.length > 0 ? (
                <ul className="mt-2 space-y-1.5">
                  {connections.map((connection) => {
                    const item = recall.items.find((i) => i.connectionId === connection.id);
                    const statusParts = [
                      t("page.recentConnection", {
                        date: new Date(connection.connectedAt).toLocaleString(i18n.language),
                      }),
                    ];
                    if (teamChatListening(connection)) {
                      statusParts.push(t("page.chatModeListen"));
                    } else if (connection.chatMode === "mcp") {
                      statusParts.push(t("page.chatModeMcp"));
                    }
                    if (connection.workerSeenAt) {
                      statusParts.push(
                        isRecentHeartbeat(connection.workerSeenAt)
                          ? t("page.workerOnline")
                          : t("page.connectionWorkerOffline"),
                      );
                    }
                    if (connection.chatSeenAt) {
                      statusParts.push(
                        t("page.connectionChatSeen", {
                          date: new Date(connection.chatSeenAt).toLocaleTimeString(i18n.language, {
                            hour: "2-digit",
                            minute: "2-digit",
                          }),
                        }),
                      );
                    }
                    return (
                      <li
                        key={connection.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <span className="text-xs font-medium text-fg">{connection.name}</span>
                          <p className="mt-0.5 text-[11px] text-muted">{statusParts.join(" · ")}</p>
                        </div>
                        {canManage ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              if (
                                confirm(
                                  t("page.revokeConnectionConfirm", {
                                    member: member.name,
                                    name: connection.name,
                                  }),
                                )
                              ) {
                                onRevokeConnection(connection.id);
                              }
                            }}
                          >
                            {t("page.revokeConnection")}
                          </button>
                        ) : null}
                        {owner && item && (
                          <TeamRecallControl
                            key={item.revision}
                            item={item}
                            name={connection.name}
                            busy={busy || recall.pending}
                            onToggle={(enabled) =>
                              recall.set(item.connectionId, item.revision, enabled)
                            }
                          />
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
            {canManage ? (
              <div className="shrink-0 self-start">
                <button
                  type="button"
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
                    type="button"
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
        );
      })}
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
