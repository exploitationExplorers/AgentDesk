import { CopyValue } from "./TeamCopyValue";
import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { Dialog } from "@agentdesk/ui";
import { Cloud, Laptop, Plug, ArrowLeft, ArrowUpRight } from "lucide-react";
import { z } from "zod";
import type { TeamDetail, TeamLocalChatPreset } from "@agentdesk/shared";
import { teamRequest, isTeamHost, teamApiUrl } from "./team-api";
import { TeamProviderIcon, type ProviderBrand } from "./TeamProviderIcon";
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
type Option = { brand?: ProviderBrand; label: string };
const presets = new Map<string, TeamLocalChatPreset>([
  ["Codex", "codex-local"],
  ["Antigravity", "antigravity"],
  ["Claude Code", "claude-code"],
  ["Gemini CLI", "gemini-cli"],
]);
const local: Option[] = [
  { brand: "Codex", label: "Codex" },
  { brand: "WorkBuddy", label: "WorkBuddy" },
  { brand: "DeepSeek", label: "DeepSeek Harness" },
  { brand: "Doubao", label: "Doubao" },
  { brand: "Antigravity", label: "Antigravity" },
  { brand: "ClaudeCode", label: "Claude Code" },
  { brand: "Trae", label: "Trae" },
  { brand: "HermesAgent", label: "Hermes" },
  { brand: "Kimi", label: "Kimi Code" },
  { brand: "OpenCode", label: "OpenCode" },
  { brand: "Cursor", label: "Cursor" },
  { brand: "Gemini", label: "Gemini CLI" },
];
const cloud: Option[] = [
  { brand: "Manus", label: "Manus" },
  { label: "Pickle" },
  { label: "Instinct" },
  { brand: "Manus", label: "Manus Cue" },
  { brand: "Gemini", label: "Gemini Agent" },
  { label: "Wabi" },
  { label: "LingGuang" },
  { label: "Aily" },
];
function Choices({ remote, select }: { remote: boolean; select: (label: string) => void }) {
  const { t } = useTranslation("team");
  const Icon = remote ? Cloud : Laptop;
  return (
    <section
      className={`min-w-0 rounded-[26px] bg-linear-to-b p-4 text-center ${remote ? "from-indigo-400/15 to-violet-400/10" : "from-orange-300/20 to-rose-300/15"}`}
    >
      <div
        className="relative mx-auto mb-2 mt-1 grid h-20 w-28 place-items-center"
        aria-hidden="true"
      >
        <Icon
          className={
            remote
              ? "size-24 fill-indigo-300/25 text-indigo-400"
              : "size-24 fill-rose-300/25 text-fg"
          }
          strokeWidth={1.1}
        />
        <span className="absolute top-9 size-3 rounded-full bg-violet-500 motion-safe:animate-pulse" />
      </div>
      <h3 className="text-lg font-bold">{t(remote ? "sharing.cloud" : "sharing.local")}</h3>
      <p className="mb-4 mt-1 text-sm text-muted">
        {t(remote ? "sharing.cloudHint" : "sharing.localHint")}
      </p>
      <div className="grid grid-cols-2 gap-2 sm:max-h-[min(39vh,342px)] sm:overflow-y-auto sm:px-1 sm:py-1">
        {(remote ? cloud : local).map(({ label, brand }) => (
          <button
            key={label}
            type="button"
            className="group flex min-h-16 min-w-0 items-center gap-2 rounded-2xl bg-surface px-2 py-2 text-left text-xs font-semibold shadow-sm transition hover:shadow-md focus-visible:ring-2 motion-safe:hover:-translate-y-0.5 md:px-3 md:text-sm"
            onClick={() => select(label)}
          >
            <TeamProviderIcon brand={brand} cloud={remote} />
            <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
          </button>
        ))}
        <button
          type="button"
          className="col-span-2 flex min-h-14 items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-muted/40 text-sm font-medium hover:bg-surface/60"
          onClick={() => select(t("sharing.custom"))}
        >
          <Plug size={18} />
          {t("sharing.other")}
        </button>
      </div>
    </section>
  );
}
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
  const [choice, setChoice] = useState<{ label: string; remote: boolean }>();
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
      const route = router.buildLocation({ to: "/team", search: { invite: result.code } });
      return {
        ...result,
        origin,
        directory: `~/.agentdesk-${crypto.randomUUID().slice(0, 12)}`,
        link: new URL(router.history.createHref(route.publicHref), window.location.origin).href,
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
  const select = (label: string, remote: boolean) => {
    setChoice({ label, remote });
    if (!remote) mutate();
  };
  const cli = isTeamHost() ? "agentdesk-team" : "agentdesk team";
  const preset = choice && !choice.remote ? presets.get(choice.label) : undefined;
  const title = invite ? t("page.inviteDialogTitle") : t("page.connectAgent");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      closeLabel={t("page.close")}
      className={`max-h-[92dvh] overflow-hidden rounded-[32px] bg-surface text-fg [&>div:first-child]:items-center [&>div:first-child]:border-0 [&>div:first-child>div]:flex-1 [&>div:first-child>div]:pl-9 [&_h2]:text-center [&_h2]:text-xl [&>div:first-child>button]:rounded-full [&>div:first-child>button]:bg-fg/5 [&>div:first-child>button]:p-2.5 ${invite || choice ? "w-[min(640px,95vw)]" : "w-[min(980px,96vw)]"}`}
    >
      {invite ? (
        <TeamInvitation
          data={data}
          issued={issued}
          expired={expired}
          pending={isPending}
          issue={() => mutate()}
        />
      ) : !choice ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Choices remote={false} select={(label) => select(label, false)} />
          <Choices remote select={(label) => select(label, true)} />
        </div>
      ) : (
        <div className="space-y-4 pb-3 text-sm">
          <button
            type="button"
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
          <h3 className="text-2xl font-semibold">{choice.label}</h3>
          <p className="leading-relaxed text-muted">
            {t(choice.remote ? "sharing.remoteGuide" : "sharing.localGuide")}
          </p>
          {choice.remote && !issued && !isError && (
            <button
              type="button"
              className="rounded-full bg-brand px-5 py-3 text-white"
              disabled={isPending}
              onClick={() => mutate()}
            >
              {t("sharing.bridge")}
            </button>
          )}
          {issued && !expired && (
            <>
              <div className="flex flex-wrap items-center gap-3 rounded-2xl border p-3">
                <input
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
              {!isTeamHost() && preset ? (
                <TeamLocalOneClickCard
                  connections={
                    data.members.find((member) => member.id === shared.memberId)?.connections ?? []
                  }
                  roomId={shared.roomId}
                  memberId={shared.memberId}
                  serverUrl={issued.origin}
                  sessionToken={token}
                  preset={preset}
                  defaultName={choice.label}
                />
              ) : null}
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
                `${cli} chat-config ${choice.label === "Codex" ? "codex" : "json"} --data-dir ${issued.directory}`,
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
