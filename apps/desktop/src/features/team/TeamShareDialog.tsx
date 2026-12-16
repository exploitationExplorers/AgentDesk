import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { isTeamHost, teamRequest } from "./team-api";
import { TeamModal } from "./TeamModal";

export interface TeamShare {
  kind: "invite" | "pair";
  text: string;
  expiresAt: string;
}

export function TeamShareDialog({ shared, onClose }: { shared: TeamShare; onClose: () => void }) {
  const { t, i18n } = useTranslation("team");
  return (
    <TeamModal
      title={t(shared.kind === "pair" ? "page.connectAgent" : "page.inviteDialogTitle")}
      close={onClose}
    >
      <p className="cc-modal-note">
        {t("page.shareSingleUse", {
          date: new Date(shared.expiresAt).toLocaleString(i18n.language),
        })}
      </p>
      <textarea
        aria-label={
          shared.kind === "pair" ? t("page.agentPairingCode") : t("page.projectInviteLink")
        }
        className="team-share"
        readOnly
        value={shared.text}
        onFocus={(event) => event.target.select()}
      />
      {shared.kind === "pair" ? (
        <>
          <p>{t("page.runOnTerminal")}</p>
          <code className="team-command">
            {isTeamHost() ? "agentdesk-team pair --server " : "agentdesk team pair --server "}
            {isTeamHost() ? window.location.origin : t("page.teamServerPlaceholder")}
          </code>
          <p className="cc-modal-note">{t("page.pairingInstructions")}</p>
          {isTeamHost() ? (
            <p>
              <a href="/downloads/TEAM-GUIDE.txt" target="_blank" rel="noreferrer">
                {t("page.connectorGuide")}
              </a>
            </p>
          ) : null}
        </>
      ) : (
        <p className="cc-modal-note">{t("page.httpsRequired")}</p>
      )}
    </TeamModal>
  );
}
export function useTeamShare(token: string | undefined, onSuccess: (share: TeamShare) => void) {
  return useMutation({
    mutationFn: async (kind: "invite" | "pair") => {
      const value = await teamRequest<{ code: string; expiresAt: string }>(
        kind === "invite" ? "/invites" : "/pairing-code",
        token,
        {},
      );
      return {
        kind,
        expiresAt: value.expiresAt,
        text:
          kind === "invite"
            ? `${window.location.origin}${window.location.pathname}#/team?invite=${encodeURIComponent(value.code)}`
            : value.code,
      };
    },
    onSuccess,
  });
}
