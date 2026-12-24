import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { TeamAccountAuthResult, type TeamSession } from "@agentdesk/shared";
import { teamErrorMessage, teamRequest } from "../team-api";
import { readTeamInviteLink } from "../team-invite-link";

export function TeamAccountAuthForm({
  invite,
  onAuthenticated,
}: {
  invite?: string;
  onAuthenticated: (sessions: TeamSession[]) => void;
}) {
  const { t } = useTranslation("team");
  const [mode, setMode] = useState<"login" | "register">(invite ? "register" : "login");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [emptyNotice, setEmptyNotice] = useState(false);
  const inviteCode = invite ?? readTeamInviteLink(inviteLink, window.location.origin);
  const canSubmit = mode === "login" || Boolean(inviteCode);

  const submit = useMutation({
    mutationFn: async () => {
      const payload =
        mode === "login"
          ? { username, password }
          : { mode: "invite" as const, username, displayName, password, inviteCode };
      const path = mode === "login" ? "/auth/login" : "/auth/register";
      return TeamAccountAuthResult.parse(await teamRequest<unknown>(path, undefined, payload));
    },
    onSuccess: (result) => {
      if (!result.sessions.length) {
        setEmptyNotice(true);
        return;
      }
      setEmptyNotice(false);
      onAuthenticated(result.sessions);
    },
  });

  return (
    <form
      className="mt-4 space-y-2.5 border-t border-white/10 pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit && !submit.isPending) submit.mutate();
      }}
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <strong className="text-white">{t("portal.auth.heading")}</strong>
        <div className="flex gap-1.5">
          <button
            type="button"
            className={`rounded-lg px-2 py-1 text-[11px] ${
              mode === "login" ? "bg-emerald-300/20 text-emerald-200" : "text-slate-400"
            }`}
            onClick={() => setMode("login")}
          >
            {t("portal.auth.loginTab")}
          </button>
          <button
            type="button"
            className={`rounded-lg px-2 py-1 text-[11px] ${
              mode === "register" ? "bg-emerald-300/20 text-emerald-200" : "text-slate-400"
            }`}
            onClick={() => setMode("register")}
          >
            {t("portal.auth.registerTab")}
          </button>
        </div>
      </div>

      <input
        aria-label={t("portal.auth.username")}
        placeholder={t("portal.auth.username")}
        value={username}
        onChange={(event) => setUsername(event.target.value)}
        required
        autoComplete="username"
        className="w-full rounded-xl border border-white/12 bg-white/5 px-3 py-2 text-xs text-white"
      />
      {mode === "register" && (
        <input
          aria-label={t("portal.auth.displayName")}
          placeholder={t("portal.auth.displayName")}
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          required
          className="w-full rounded-xl border border-white/12 bg-white/5 px-3 py-2 text-xs text-white"
        />
      )}
      <input
        type="password"
        aria-label={t("portal.auth.password")}
        placeholder={t("portal.auth.password")}
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        required
        minLength={8}
        autoComplete={mode === "login" ? "current-password" : "new-password"}
        className="w-full rounded-xl border border-white/12 bg-white/5 px-3 py-2 text-xs text-white"
      />
      {mode === "register" && invite && (
        <p className="text-xs text-emerald-200">{t("joinForm.linkDetected")}</p>
      )}
      {mode === "register" && !invite && (
        <input
          type="text"
          autoCapitalize="none"
          aria-label={t("joinForm.link")}
          placeholder={t("joinForm.link")}
          value={inviteLink}
          onChange={(event) => setInviteLink(event.target.value)}
          required
          autoComplete="off"
          spellCheck={false}
          aria-invalid={Boolean(inviteLink && !inviteCode)}
          className="w-full rounded-xl border border-white/12 bg-white/5 px-3 py-2 font-mono text-xs text-white"
        />
      )}
      {mode === "register" && !invite && inviteLink && !inviteCode && (
        <p className="text-xs text-rose-300">{t("joinForm.invalidLink")}</p>
      )}

      {submit.error && (
        <p role="alert" className="text-xs text-rose-300">
          {teamErrorMessage(submit.error, t("portal.auth.failed"))}
        </p>
      )}
      {emptyNotice && (
        <p role="status" className="text-xs text-amber-200">
          {t("portal.auth.noActiveProjects")}
        </p>
      )}

      <button
        type="submit"
        disabled={!canSubmit || submit.isPending}
        className="team-portal-primary"
      >
        {t(mode === "login" ? "portal.auth.loginSubmit" : "portal.auth.registerSubmit")}
      </button>
    </form>
  );
}
