import { teamRole, type TeamDetail, type TeamSession } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";
import { TeamHttpError, teamErrorMessage } from "./team-api";

interface TeamIdentityProps {
  current: TeamSession;
  identities: TeamSession[];
  detail?: TeamDetail;
  onSelect: (session: TeamSession) => void;
  onJoin: () => void;
  onSignOut?: () => void;
}

export function TeamIdentitySwitch({
  current,
  identities,
  detail,
  onSelect,
  onJoin,
  onSignOut,
}: TeamIdentityProps) {
  const { t } = useTranslation("team");
  // Only credentials obtained on this browser can select an identity. A room's roster cannot.
  const accounts = identities.filter((session) => session.room.id === current.room.id);
  return (
    <select
      aria-label={t("access.switchIdentity")}
      className="max-w-48 truncate rounded-lg border border-current/15 bg-transparent px-2 py-1.5 text-xs"
      value={current.member.id}
      onChange={(event) => {
        const memberId = event.currentTarget.value;
        if (memberId === "join") return onJoin();
        if (memberId === "signout") return onSignOut?.();
        const next = accounts.find((account) => account.member.id === memberId);
        if (next) onSelect(next);
      }}
    >
      {accounts.map(({ member }) => {
        const active = detail?.members.find((item) => item.id === member.id);
        return (
          <option key={member.id} value={member.id} className="bg-surface text-fg">
            {active?.name ?? member.name} · {t(`access.roles.${teamRole(active ?? member)}`)}
          </option>
        );
      })}
      <option value="join" className="bg-surface text-fg">
        {t("page.joinWithInvite")}
      </option>
      {onSignOut && (
        <option value="signout" className="bg-surface text-fg">
          {t("page.signOutSession")}
        </option>
      )}
    </select>
  );
}

export function TeamSessionAlert({
  error,
  onRefresh,
  onRejoin,
  onRemove,
}: {
  error: unknown;
  onRefresh: () => void;
  onRejoin: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation("team");
  const expired = error instanceof TeamHttpError && (error.status === 401 || error.status === 403);
  const reason = error instanceof TeamHttpError ? error.serverMessage : undefined;
  const message =
    reason === "TEAM_WORKER_CHANGED"
      ? t("command.changed")
      : reason === "TEAM_DELIVERY_REVIEW_UNAVAILABLE"
        ? t("opinion.changed")
        : reason === "TEAM_DELIVERY_REVIEW_PENDING"
          ? t("opinion.pending")
          : teamErrorMessage(error, t("error"));
  return (
    <div role="alert" className="cc-action-error">
      <span>{expired ? t("page.sessionExpired") : message}</span>
      <button onClick={onRefresh}>{t("page.refresh")}</button>
      {expired && <button onClick={onRejoin}>{t("page.rejoinWithInvite")}</button>}
      <button onClick={onRemove}>{t("page.removeBrowserSession")}</button>
    </div>
  );
}
