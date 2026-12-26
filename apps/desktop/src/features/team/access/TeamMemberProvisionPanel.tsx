import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Check, Copy, KeyRound, RefreshCw, UserPlus } from "lucide-react";
import {
  TeamAccountProvisionResult,
  TeamAccountResetPasswordResult,
  TeamAccountRosterEntry,
  TeamBusinessRole,
  type TeamBusinessRole as BusinessRole,
  type TeamDetail,
} from "@agentdesk/shared";
import { isTeamHost, teamErrorMessage, teamRequest } from "../team-api";

interface Props {
  team: TeamDetail;
  token: string;
  refreshed: () => Promise<unknown>;
}

interface IssuedCredential {
  username: string;
  initialPassword: string;
  roleLabel: string;
  displayName: string;
}

export function TeamMemberProvisionPanel({ team, token, refreshed }: Props) {
  const { t } = useTranslation("team");
  const queryClient = useQueryClient();
  const rosterKey = ["team", team.room.id, "provisioned-accounts"];
  const [role, setRole] = useState<BusinessRole>("operations");
  const [displayName, setDisplayName] = useState("");
  const [credMode, setCredMode] = useState<"auto" | "manual">("auto");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [issued, setIssued] = useState<IssuedCredential>();
  const [copied, setCopied] = useState(false);

  const rosterQuery = useQuery({
    queryKey: rosterKey,
    retry: false,
    queryFn: async ({ signal }) =>
      TeamAccountRosterEntry.array().parse(
        await teamRequest<unknown>("/auth/accounts", token, undefined, signal),
      ),
  });

  const provision = useMutation({
    mutationFn: async () =>
      TeamAccountProvisionResult.parse(
        await teamRequest<unknown>("/auth/provision", token, {
          displayName: displayName.trim(),
          role,
          ...(credMode === "manual" && username.trim() ? { username: username.trim() } : {}),
          ...(credMode === "manual" && password.trim() ? { password: password.trim() } : {}),
        }),
      ),
    onSuccess: async (result) => {
      setIssued({
        username: result.username,
        initialPassword: result.initialPassword,
        roleLabel: t(`access.roles.${result.role}`),
        displayName: result.member.name,
      });
      setCopied(false);
      setDisplayName("");
      setUsername("");
      setPassword("");
      await Promise.all([queryClient.invalidateQueries({ queryKey: rosterKey }), refreshed()]);
    },
  });

  const resetPwd = useMutation({
    mutationFn: async (entry: TeamAccountRosterEntry) => ({
      entry,
      result: TeamAccountResetPasswordResult.parse(
        await teamRequest<unknown>("/auth/reset-password", token, { accountId: entry.accountId }),
      ),
    }),
    onSuccess: ({ entry, result }) => {
      setIssued({
        username: result.username,
        initialPassword: result.initialPassword,
        roleLabel: t(`access.roles.${entry.role}`),
        displayName: entry.displayName,
      });
      setCopied(false);
    },
  });

  function copyIssued() {
    if (!issued) return;
    const portalUrl = `${window.location.origin}${isTeamHost() ? "/team/" : "/#/team"}`;
    const text = t("onboarding.provision.copyTemplate", {
      project: team.room.name,
      role: issued.roleLabel,
      url: portalUrl,
      username: issued.username,
      password: issued.initialPassword,
    });
    void navigator.clipboard?.writeText(text);
    setCopied(true);
  }

  const manualInvalid = credMode === "manual" && (!username.trim() || password.length < 8);
  const canSubmit = displayName.trim().length > 0 && !manualInvalid && !provision.isPending;

  return (
    <div
      data-testid="team-member-provision"
      className="space-y-4 rounded-2xl border border-white/12 bg-white/[0.03] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-base font-semibold text-white">
            <UserPlus size={17} className="text-emerald-300" />
            {t("onboarding.provision.title")}
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">{t("onboarding.provision.subtitle")}</p>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            {TeamBusinessRole.options.map((candidate) => (
              <button
                key={candidate}
                type="button"
                onClick={() => setRole(candidate)}
                className={`rounded-xl border p-2.5 text-left text-xs transition ${
                  role === candidate
                    ? "border-cyan-300/60 bg-cyan-400/12 text-cyan-100"
                    : "border-white/10 bg-white/[0.03] text-slate-300 hover:border-white/20"
                }`}
              >
                <div className="font-semibold">{t(`access.roles.${candidate}`)}</div>
                <div className="mt-0.5 text-[11px] opacity-80">
                  {t(`onboarding.provision.roleHint.${candidate}`)}
                </div>
              </button>
            ))}
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="text-slate-300">{t("onboarding.provision.displayName")}</span>
              <input
                aria-label={t("onboarding.provision.displayName")}
                value={displayName}
                placeholder={t("onboarding.provision.displayNamePlaceholder")}
                onChange={(event) => setDisplayName(event.target.value)}
                className="w-full rounded-lg border border-white/15 bg-[#0d101c] px-3 py-2 text-xs text-white"
              />
            </label>
            <div className="space-y-1 text-xs">
              <span className="block text-slate-300">
                {t("onboarding.provision.credModeLabel")}
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setCredMode("auto")}
                  className={`rounded-lg border px-2 py-2 text-xs font-medium ${
                    credMode === "auto"
                      ? "border-cyan-300/60 bg-cyan-300 text-slate-950"
                      : "border-white/15 bg-white/5 text-slate-300"
                  }`}
                >
                  {t("onboarding.provision.modeAuto")}
                </button>
                <button
                  type="button"
                  onClick={() => setCredMode("manual")}
                  className={`rounded-lg border px-2 py-2 text-xs font-medium ${
                    credMode === "manual"
                      ? "border-cyan-300/60 bg-cyan-300 text-slate-950"
                      : "border-white/15 bg-white/5 text-slate-300"
                  }`}
                >
                  {t("onboarding.provision.modeManual")}
                </button>
              </div>
            </div>
          </div>

          {credMode === "manual" && (
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="space-y-1 text-xs">
                <span className="text-slate-300">{t("onboarding.provision.username")}</span>
                <input
                  aria-label={t("onboarding.provision.username")}
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  className="w-full rounded-lg border border-white/15 bg-[#0d101c] px-3 py-2 font-mono text-xs text-white"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-slate-300">{t("onboarding.provision.password")}</span>
                <input
                  aria-label={t("onboarding.provision.password")}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="w-full rounded-lg border border-white/15 bg-[#0d101c] px-3 py-2 font-mono text-xs text-white"
                />
              </label>
            </div>
          )}

          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => provision.mutate()}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-300 px-4 py-2 text-xs font-semibold text-slate-950 disabled:opacity-45"
          >
            <UserPlus size={14} />
            {t("onboarding.provision.createAction")}
          </button>

          {(provision.error || resetPwd.error) && (
            <p role="alert" className="text-xs text-rose-300">
              {teamErrorMessage(provision.error ?? resetPwd.error, t("onboarding.provision.error"))}
            </p>
          )}
        </div>

        <div className="space-y-3">
          {issued && (
            <div
              data-testid="provisioned-credential-card"
              className="space-y-2 rounded-xl border border-emerald-300/40 bg-emerald-400/10 p-3 text-xs text-emerald-50"
            >
              <div className="flex items-center justify-between gap-2">
                <strong className="flex items-center gap-1.5 text-emerald-200">
                  <KeyRound size={14} />
                  {t("onboarding.provision.issuedTitle", {
                    name: issued.displayName,
                    role: issued.roleLabel,
                  })}
                </strong>
                <button
                  type="button"
                  onClick={copyIssued}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-300 px-2.5 py-1 text-[11px] font-semibold text-slate-950"
                >
                  {copied ? <Check size={12} /> : <Copy size={12} />}
                  {t(copied ? "onboarding.provision.copied" : "onboarding.provision.copyAction")}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                <div className="rounded-lg bg-black/30 px-2.5 py-1.5">
                  <span className="block text-emerald-200/70">
                    {t("onboarding.provision.username")}
                  </span>
                  <strong>{issued.username}</strong>
                </div>
                <div className="rounded-lg bg-black/30 px-2.5 py-1.5">
                  <span className="block text-emerald-200/70">
                    {t("onboarding.provision.initialPassword")}
                  </span>
                  <strong>{issued.initialPassword}</strong>
                </div>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <h4 className="text-xs font-semibold text-slate-300">
              {t("onboarding.provision.rosterTitle")}
            </h4>
            {!rosterQuery.data?.length ? (
              <p className="rounded-xl border border-white/8 bg-white/[0.02] p-3 text-xs text-slate-400">
                {t("onboarding.provision.rosterEmpty")}
              </p>
            ) : (
              <ul className="max-h-48 space-y-1.5 overflow-auto">
                {rosterQuery.data.map((entry) => (
                  <li
                    key={entry.accountId}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-white">{entry.displayName}</span>
                      <span className="ml-2 rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-cyan-200">
                        {t(`access.roles.${entry.role}`)}
                      </span>
                      <p className="truncate font-mono text-[11px] text-slate-400">
                        {entry.username}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        resetPwd.isPending || entry.revoked || entry.memberId === team.me.id
                      }
                      onClick={() => resetPwd.mutate(entry)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1 text-[11px] hover:bg-white/10"
                    >
                      <RefreshCw size={11} />
                      {t("onboarding.provision.resetAction")}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
