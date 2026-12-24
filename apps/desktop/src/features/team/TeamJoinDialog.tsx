import { useMutation } from "@tanstack/react-query";
import { TeamSession } from "@agentdesk/shared";
import { useId, useRef, useState } from "react";
import { Button, Dialog, Field, Input } from "@agentdesk/ui";
import { ArrowRight, Link2, MailCheck } from "lucide-react";
import { teamErrorMessage, teamRequest } from "./team-api";
import { useTranslation } from "react-i18next";
import { readTeamInviteLink } from "./team-invite-link";

export function TeamJoinDialog({
  invite,
  onJoined,
  onClose,
}: {
  invite?: string;
  onJoined: (session: TeamSession) => Promise<void>;
  onClose: () => void;
}) {
  const id = useId();
  const firstField = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState("");
  const [name, setName] = useState("");
  const code = invite ?? readTeamInviteLink(link, window.location.origin);
  const join = useMutation({
    mutationFn: async (input: { code: string; name: string }) =>
      TeamSession.parse(await teamRequest<unknown>("/join", undefined, input)),
    onSuccess: onJoined,
  });
  const { t } = useTranslation("team");

  return (
    <Dialog
      open
      title={t("dialogs.joinProject")}
      description={t("joinForm.description")}
      closeLabel={t("page.close")}
      className="w-[min(440px,calc(100vw-2rem))]"
      onOpenChange={(open) => {
        if (!open && !join.isPending) onClose();
      }}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        firstField.current?.focus();
      }}
      footer={
        <>
          <Button type="button" variant="ghost" disabled={join.isPending} onClick={onClose}>
            {t("page.close")}
          </Button>
          <Button
            type="submit"
            variant="primary"
            form={id}
            loading={join.isPending}
            disabled={!code || !name.trim()}
          >
            {t("joinForm.submit")}
            <ArrowRight aria-hidden="true" className="size-4" />
          </Button>
        </>
      }
    >
      <form
        id={id}
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (code && name.trim() && !join.isPending) join.mutate({ code, name: name.trim() });
        }}
      >
        <div className="flex items-center gap-3 rounded-xl border border-brand/20 bg-brand/8 p-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand/15 text-brand">
            {invite ? (
              <MailCheck aria-hidden="true" className="size-4" />
            ) : (
              <Link2 aria-hidden="true" className="size-4" />
            )}
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium text-fg">
              {t(invite ? "joinForm.linkDetected" : "joinForm.linkNeeded")}
            </p>
            <p className="text-xs leading-relaxed text-muted">
              {t(invite ? "joinForm.linkDetectedHint" : "joinForm.linkNeededHint")}
            </p>
          </div>
        </div>
        {!invite && (
          <Field label={t("joinForm.link")} htmlFor={`${id}-link`}>
            <Input
              id={`${id}-link`}
              ref={firstField}
              type="text"
              autoCapitalize="none"
              value={link}
              onChange={(event) => setLink(event.target.value)}
              required
              autoComplete="off"
              spellCheck={false}
              disabled={join.isPending}
              aria-invalid={Boolean(link && !code)}
              aria-describedby={link && !code ? `${id}-link-error` : undefined}
            />
            {link && !code && (
              <p id={`${id}-link-error`} className="text-xs text-danger">
                {t("joinForm.invalidLink")}
              </p>
            )}
          </Field>
        )}
        <Field label={t("joinForm.name")} htmlFor={`${id}-name`}>
          <Input
            id={`${id}-name`}
            ref={invite ? firstField : undefined}
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
            maxLength={80}
            autoComplete="nickname"
            disabled={join.isPending}
          />
        </Field>
        <p className="text-xs leading-relaxed text-muted">{t("joinForm.note")}</p>
        {join.error && (
          <p role="alert" className="text-sm text-danger">
            {teamErrorMessage(join.error, t("joinForm.error"))}
          </p>
        )}
      </form>
    </Dialog>
  );
}
