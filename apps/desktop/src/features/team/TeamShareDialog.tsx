import { useMutation } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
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
  const router = useRouter();
  return useMutation({
    mutationFn: async (kind: "invite" | "pair") => {
      const value = await teamRequest<{ code: string; expiresAt: string }>(
        kind === "invite" ? "/invites" : "/pairing-code",
        token,
        {},
      );
      const { code, expiresAt } = value;
      if (kind === "pair") return { kind, expiresAt, text: code };

      const route = router.buildLocation({ to: "/team", search: { invite: code } });
      const href = router.history.createHref(route.publicHref);
      return { kind, expiresAt, text: new URL(href, window.location.origin).href };
    },
    onSuccess,
  });
}
