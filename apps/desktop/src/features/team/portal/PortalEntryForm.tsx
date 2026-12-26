import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { TeamPortalInput, TeamProjectSetupCode, type TeamRoomSetupInput } from "@agentdesk/shared";
import { TeamHttpError } from "../team-api";
import { readTeamInviteLink } from "../team-invite-link";
import { TeamProjectCreationDialog } from "../TeamProjectCreationDialog";

type Mode = TeamPortalInput["mode"];
function setupGrant(link: string) {
  const code = TeamProjectSetupCode.safeParse(link.trim());
  if (code.success) return code.data;
  try {
    const url = new URL(link);
    if (
      url.origin !== location.origin ||
      url.username ||
      url.password ||
      url.pathname.replace(/\/$/, "") !== "/team"
    )
      return;
    return TeamProjectSetupCode.safeParse(url.searchParams.get("setup")).data;
  } catch {
    return;
  }
}
export function PortalEntryForm({
  mode,
  select,
  setup,
  invite,
  enter,
}: {
  mode: Mode;
  select: (mode: Mode) => void;
  setup?: string;
  invite?: string;
  enter: (input: TeamPortalInput) => Promise<void>;
}) {
  const { t } = useTranslation("team");
  const [busy, setBusy] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<TeamRoomSetupInput>();
  const [link, setLink] = useState("");
  const opener = useRef<HTMLButtonElement>(null);
  const setupMode = mode === "setup",
    register = mode !== "login";
  const supplied = setupMode ? setup : invite;
  const code = setupMode
    ? setupGrant(supplied ?? link)
    : readTeamInviteLink(supplied ?? link, location.origin);
  const submit = async (form: HTMLFormElement) => {
    if (busy) return;
    const fields = new FormData(form);
    const read = (key: string) => String(fields.get(key) ?? "");
    const account = { mode, username: read("username"), password: read("password") };
    const displayName = read("displayName");
    const payload = TeamPortalInput.safeParse(
      !register
        ? account
        : setupMode
          ? {
              ...account,
              code,
              displayName,
              project: {
                repository: draft?.repository,
                baseRevision: draft?.baseRevision,
                additionalRepositories: draft?.additionalRepositories,
                name: read("project"),
                goal: read("goal"),
              },
            }
          : { ...account, displayName, inviteCode: code },
    );
    if (!payload.success)
      return setError(t(register && !code ? "gateway.invalidLink" : "gateway.invalid"));
    setBusy(true);
    setError("");
    try {
      await enter(payload.data);
    } catch (e) {
      const message = e instanceof TeamHttpError ? e.serverMessage : "";
      setError(
        message === "TEAM_ACCOUNT_EXISTS"
          ? t("gateway.taken")
          : message === "TEAM_PROJECT_SETUP_EXPIRED"
            ? t("projectForm.setupExpired")
            : message === "TEAM_REPOSITORY_LOOKUP_FAILED"
              ? t("projectForm.repositoryLookupFailed")
              : message === "TEAM_REPOSITORY_LOOKUP_UNSUPPORTED"
                ? t("projectForm.unsupportedRepository")
                : e instanceof TeamHttpError && e.status === 401
                  ? t(register ? "gateway.invalidLink" : "gateway.credentials")
                  : t("gateway.failed"),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <form
        className="tq-form"
        key={mode}
        onSubmit={(e) => {
          e.preventDefault();
          void submit(e.currentTarget);
        }}
      >
        <h2>{t(`gateway.heading.${mode}`)}</h2>
        <div className="tq-tabs">
          {(["login", "invite", "setup"] as const).map((item) => (
            <button
              type="button"
              key={item}
              aria-pressed={mode === item}
              disabled={busy}
              onClick={() => {
                if (item !== mode) {
                  select(item);
                  setError("");
                  setLink("");
                  setDraft(undefined);
                }
              }}
            >
              {t(`gateway.tabs.${item}`)}
            </button>
          ))}
        </div>
        <p>{t(`gateway.help.${mode}`)}</p>
        {register && !supplied && (
          <label>
            {t(setupMode ? "gateway.creationLink" : "joinForm.link")}
            <input
              type="password"
              autoComplete="off"
              disabled={busy}
              required
              value={link}
              onChange={(e) => setLink(e.currentTarget.value)}
            />
          </label>
        )}
        {register && supplied && (
          <p role="status">{t(code ? "gateway.detected" : "gateway.invalidLink")}</p>
        )}
        {setupMode && (
          <>
            <label>
              {t("projectForm.name")}
              <input
                key={draft?.name}
                defaultValue={draft?.name}
                name="project"
                disabled={busy}
                maxLength={100}
                required
              />
            </label>
            <label>
              {t("projectForm.goal")}
              <input
                key={draft?.goal}
                defaultValue={draft?.goal}
                name="goal"
                disabled={busy}
                maxLength={12000}
                required
              />
            </label>
            <button
              className="tq-link"
              type="button"
              disabled={!code || busy}
              ref={opener}
              onClick={() => setAdvanced(true)}
            >
              {draft?.repository
                ? t("gateway.bound", { count: 1 + (draft.additionalRepositories?.length ?? 0) })
                : t("gateway.advanced")}
            </button>
            {draft?.repository && (
              <details>
                <summary>{t("projectForm.template.repositories")}</summary>
                {[
                  draft.repository,
                  ...(draft.additionalRepositories ?? []).map((r) => r.repository),
                ].map((repo) => (
                  <p className="break-all" key={repo}>
                    {repo}
                  </p>
                ))}
              </details>
            )}
          </>
        )}
        {register && (
          <label>
            {t("portal.auth.displayName")}
            <input
              key={draft?.ownerName}
              name="displayName"
              defaultValue={draft?.ownerName}
              autoComplete="name"
              required
              maxLength={80}
              disabled={busy}
            />
          </label>
        )}
        <label>
          {t("gateway.user")}
          <input
            name="username"
            autoCapitalize="none"
            autoComplete="username"
            required
            minLength={3}
            maxLength={64}
            disabled={busy}
          />
        </label>
        <label>
          {t("gateway.password")}
          <input
            name="password"
            type="password"
            autoComplete={register ? "new-password" : "current-password"}
            minLength={8}
            maxLength={128}
            required
            disabled={busy}
          />
        </label>
        {error && (
          <p className="tq-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy}>
          {busy ? t("gateway.working") : t(`gateway.submit.${mode}`)}
        </button>
      </form>
      {advanced && code && (
        <TeamProjectCreationDialog
          setupCode={code}
          onDraft={(value) => {
            setDraft(value);
            setAdvanced(false);
          }}
          onClose={() => setAdvanced(false)}
          returnFocus={() => opener.current?.focus()}
        />
      )}
    </>
  );
}
