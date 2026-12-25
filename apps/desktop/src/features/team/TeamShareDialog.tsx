import { CopyValue } from "./TeamCopyValue";
import { useState, useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { Dialog } from "@agentdesk/ui";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { z } from "zod";
import type { TeamDetail, TeamAgentOption } from "@agentdesk/shared";
import { teamRequest, isTeamHost, teamApiUrl } from "./team-api";
import { TeamAgentPicker } from "./TeamAgentPicker";
import { TeamInvitation } from "./TeamInvitation";
import { TeamLocalOneClickCard } from "./TeamLocalOneClickCard";

export interface TeamShare {
  kind: "invite" | "pair";
  roomId: string;
  memberId: string;
}
const ticket = z.object({
  code: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  expiresAt: z.iso.datetime(),
});
export function TeamShareDialog({
  shared,
  token,
  data,
  onClose,
}: {
  shared: TeamShare;
  token: string;
  data: TeamDetail;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation("team");
  const router = useRouter();
  const invite = shared.kind === "invite";
  const [choice, setChoice] = useState<TeamAgentOption>();
  const trigger = useRef<HTMLElement | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (choice) back.current?.focus();
    else trigger.current?.focus();
  }, [choice]);
  const preset = choice?.preset;
  const remote = choice?.host === "cloud";
  const localOrigin = useQuery({
    queryKey: ["team-desktop-origin", shared.roomId, shared.memberId],
    enabled: !!preset && !isTeamHost(),
    queryFn: async () => new URL(await teamApiUrl("/room")).origin,
    retry: false,
  });
  const {
    mutate,
    reset,
    isPending,
    isError,
    data: issued,
  } = useMutation({
    gcTime: 0,
    retry: false,
    mutationFn: async () => {
      const origin = new URL(await teamApiUrl("/room")).origin;
      const result = ticket.parse(
        await teamRequest<unknown>(invite ? "/invites" : "/pairing-code", token, {}),
      );
      const route = invite
        ? router.buildLocation({ to: "/team", search: { invite: result.code } })
        : undefined;
      return {
        ...result,
        origin,
        directory: `~/.agentdesk-${crypto.randomUUID().slice(0, 12)}`,
        link: route
          ? new URL(router.history.createHref(route.publicHref), window.location.origin).href
          : "",
      };
    },
  });
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    setExpired(false);
    if (!issued) return;
    const timer = setTimeout(
      () => setExpired(true),
      Math.max(0, Date.parse(issued.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [issued]);
  const cli = isTeamHost() ? "agentdesk-team" : "agentdesk team";
  const title = invite ? t("page.inviteDialogTitle") : t("page.connectAgent");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      closeLabel={t("page.close")}
      className={`max-h-[92dvh] overflow-hidden rounded-[32px] bg-surface text-fg [&>div:first-child]:items-center [&>div:first-child]:border-0 [&>div:first-child>div]:flex-1 [&>div:first-child>div]:pl-9 [&_h2]:text-center [&_h2]:text-xl [&>div:first-child>button]:rounded-full [&>div:first-child>button]:bg-fg/5 [&>div:first-child>button]:p-2.5 ${invite || choice ? "w-[min(640px,95vw)]" : "ap-modal"}`}
    >
      {invite ? (
        <TeamInvitation
          data={data}
          issued={issued}
          expired={expired}
          pending={isPending}
          issue={() => mutate()}
        />
      ) : (
        <div hidden={Boolean(choice)}>
          <TeamAgentPicker
            onSelect={(item) => {
              trigger.current =
                document.activeElement instanceof HTMLElement ? document.activeElement : null;
              setChoice(item);
            }}
          />
        </div>
      )}
      {choice && (
        <div className="space-y-4 pb-3 text-sm">
          <button
            type="button"
            ref={back}
            disabled={isPending}
            className="flex items-center gap-2 text-muted hover:text-fg"
            onClick={() => {
              reset();
              setChoice(undefined);
            }}
          >
            <ArrowLeft size={16} />
            {t("sharing.back")}
          </button>
          <h3 className="text-2xl font-semibold">{choice.name}</h3>
          <p className="leading-relaxed text-muted">
            {t(
              remote
                ? "sharing.remoteGuide"
                : preset
                  ? "sharing.localGuide"
                  : "connect.manualGuide",
            )}
          </p>
          {!isTeamHost() && preset && localOrigin.data && (
            <TeamLocalOneClickCard
              key={preset}
              connections={
                data.members.find((member) => member.id === shared.memberId)?.connections ?? []
              }
              roomId={shared.roomId}
              memberId={shared.memberId}
              serverUrl={localOrigin.data}
              sessionToken={token}
              preset={preset}
              defaultName={choice.name}
            />
          )}
          {preset && localOrigin.isError && <p role="alert">{t("connect.originError")}</p>}
          {!issued && !isError && (
            <button
              type="button"
              className="rounded-full bg-brand px-5 py-3 text-white"
              disabled={isPending}
              onClick={() => mutate()}
            >
              {t(remote ? "sharing.bridge" : "connect.manualCode")}
            </button>
          )}
          {issued && !expired && (
            <>
              <div className="flex flex-wrap items-center gap-3 rounded-2xl border p-3">
                <input
                  autoComplete="off"
                  className="min-w-0 flex-1 bg-transparent font-mono text-sm"
                  aria-label={t("page.agentPairingCode")}
                  readOnly
                  value={issued.code}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <CopyValue value={issued.code} label={t("sharing.copyCode")} />
              </div>
              <p className="text-xs text-muted">
                {t("page.shareSingleUse", {
                  date: new Date(issued.expiresAt).toLocaleString(i18n.language),
                })}
              </p>
              {preset ? (
                <div className="space-y-2 rounded-2xl border border-brand/30 bg-brand/[0.06] p-3">
                  <p className="font-medium text-fg">{t("sharing.quickConnect")}</p>
                  <p className="text-xs text-muted">{t("sharing.quickConnectHint")}</p>
                  <div className="flex flex-wrap items-center gap-2 rounded-xl bg-surface p-2.5">
                    <code className="min-w-40 flex-1 select-all break-all text-xs">
                      {`${cli} chat-connect --server ${issued.origin} --auto-reply ${preset} --data-dir ${issued.directory}`}
                    </code>
                    <CopyValue
                      value={`${cli} chat-connect --server ${issued.origin} --auto-reply ${preset} --data-dir ${issued.directory}`}
                      label={t("sharing.copy")}
                    />
                  </div>
                </div>
              ) : null}
              {[
                `${cli} pair --server ${issued.origin} --data-dir ${issued.directory}`,
                `${cli} chat-config ${preset === "codex-local" ? "codex" : "json"} --data-dir ${issued.directory}`,
                preset
                  ? `${cli} chat-listen --auto-reply ${preset} --data-dir ${issued.directory}`
                  : `${cli} chat-listen --runner-config ${issued.directory}/chat.json --data-dir ${issued.directory}`,
              ].map((command, index) => (
                <div key={command}>
                  <p className="mb-2 font-medium">
                    {t(
                      index === 0
                        ? "sharing.pair"
                        : index === 1
                          ? "sharing.manual"
                          : preset
                            ? "sharing.autoPreset"
                            : "sharing.auto",
                    )}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 rounded-xl bg-fg/5 p-3">
                    <code className="min-w-40 flex-1 select-all break-all text-xs">{command}</code>
                    <CopyValue value={command} label={t("sharing.copy")} />
                  </div>
                </div>
              ))}
              <p className="text-xs text-muted">
                {t(preset ? "sharing.presetWarning" : "sharing.warning")}
              </p>
            </>
          )}
          {expired && issued && (
            <button type="button" className="underline" onClick={() => mutate()}>
              {t("sharing.renew")}
            </button>
          )}
          {isTeamHost() && (
            <a
              className="inline-flex items-center gap-1 underline"
              href="/downloads/TEAM-GUIDE.txt"
              target="_blank"
              rel="noreferrer"
            >
              {t("page.connectorGuide")}
              <ArrowUpRight size={14} />
            </a>
          )}
        </div>
      )}
      {isPending && <p role="status">{t("sharing.issuing")}</p>}
      {isError && (
        <p role="alert" className="text-danger">
          {t("sharing.failed")}{" "}
          {!invite && (
            <button type="button" className="underline" onClick={() => mutate()}>
              {t("sharing.retry")}
            </button>
          )}
        </p>
      )}
    </Dialog>
  );
}
