import { useMutation } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Button, Dialog, Field, Input } from "@agentdesk/ui";
import { Check, Copy } from "lucide-react";
import { isTeamHost, teamRequest } from "./team-api";
import { TeamModal } from "./TeamModal";

export interface TeamShare {
  kind: "invite" | "pair";
  text: string;
  expiresAt: string;
}

export function TeamShareDialog({ shared, onClose }: { shared: TeamShare; onClose: () => void }) {
  const { t, i18n } = useTranslation("team");
  const expiresAt = new Date(shared.expiresAt).toLocaleString(i18n.language);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");

  if (shared.kind === "invite") {
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        title={t("page.inviteDialogTitle")}
        description={t("joinForm.shareHint")}
        closeLabel={t("page.close")}
        className="w-[min(460px,calc(100vw-2rem))]"
        footer={
          <Button
            type="button"
            variant="primary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(shared.text);
                setCopyStatus("copied");
              } catch {
                setCopyStatus("failed");
              }
            }}
          >
            {copyStatus === "copied" ? (
              <Check aria-hidden="true" className="size-4" />
            ) : (
              <Copy aria-hidden="true" className="size-4" />
            )}
            {t(copyStatus === "copied" ? "joinForm.copied" : "joinForm.copyLink")}
          </Button>
        }
      >
        <div className="space-y-3">
          <Field label={t("page.projectInviteLink")} htmlFor="team-project-invite-link">
            <Input
              id="team-project-invite-link"
              className="font-mono text-xs"
              readOnly
              value={shared.text}
              onFocus={(event) => event.currentTarget.select()}
            />
          </Field>
          <p className="text-xs leading-relaxed text-muted">
            {t("page.shareSingleUse", { date: expiresAt })}
          </p>
          {!isTeamHost() && <p className="text-xs text-muted">{t("page.httpsRequired")}</p>}
          {copyStatus === "failed" && (
            <p className="text-xs text-danger" role="alert">
              {t("joinForm.copyFailed")}
            </p>
          )}
        </div>
      </Dialog>
    );
  }

  return (
    <TeamModal title={t("page.connectAgent")} close={onClose}>
      <p className="cc-modal-note">{t("page.shareSingleUse", { date: expiresAt })}</p>
      <textarea
        aria-label={t("page.agentPairingCode")}
        className="team-share"
        readOnly
        value={shared.text}
        onFocus={(event) => event.target.select()}
      />
      <p>{t("page.runOnTerminal")}</p>
      <code className="team-command">
        {isTeamHost() ? "agentdesk-team pair --server " : "agentdesk team pair --server "}
        {isTeamHost() ? window.location.origin : t("page.teamServerPlaceholder")}
      </code>
      <p className="cc-modal-note">{t("page.pairingInstructions")}</p>
      {isTeamHost() && (
        <p>
          <a href="/downloads/TEAM-GUIDE.txt" target="_blank" rel="noreferrer">
            {t("page.connectorGuide")}
          </a>
        </p>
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
