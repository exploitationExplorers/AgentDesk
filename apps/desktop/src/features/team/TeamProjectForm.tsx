import { useEffect, useRef, useState } from "react";
import { Button, Field, Input, Textarea } from "@agentdesk/ui";
import type { TeamRoomSetupInput } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";
import { isTeamHost, teamErrorMessage } from "./team-api";
import { TeamPlannerSetupCard } from "./onboarding/TeamPlannerSetupCard";
import { TeamRepoDiscoveryPanel } from "./onboarding/TeamRepoDiscoveryPanel";

const EXAMPLE_REPOSITORY_URL = "https://github.com/team/project.git";

export type TeamProjectDraft = Omit<TeamRoomSetupInput, "ownerName">;

type TeamProjectFormProps = {
  id: string;
  active: boolean;
  focusField: "name" | "owner";
  draft: TeamProjectDraft;
  setupCode?: string;
  busy: boolean;
  needsSetup: boolean;
  error: unknown;
  onChange: (draft: TeamProjectDraft) => void;
  onSubmit: (input: TeamRoomSetupInput) => void;
};

export function TeamProjectForm({
  id,
  active,
  focusField,
  draft,
  setupCode,
  busy,
  needsSetup,
  error,
  onChange,
  onSubmit,
}: TeamProjectFormProps) {
  const { t } = useTranslation("team", { keyPrefix: "projectForm" });
  const teamHost = isTeamHost();
  const ownerInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const { additionalRepositories = [], ...project } = draft;
  const [bindRepo, setBindRepo] = useState(!teamHost || !!draft.repository);
  const serverMessage = teamErrorMessage(error, t("error"));
  const errorMessage =
    {
      TEAM_PROJECT_SETUP_EXPIRED: t("setupExpired"),
      TEAM_REPOSITORY_LOOKUP_UNSUPPORTED: t("unsupportedRepository"),
      TEAM_REPOSITORY_LOOKUP_FAILED: t("repositoryLookupFailed"),
    }[serverMessage] ?? serverMessage;

  useEffect(() => {
    if (draft.repository || draft.baseRevision) setBindRepo(true);
  }, [draft.repository, draft.baseRevision]);

  useEffect(() => {
    if (active) (focusField === "owner" ? ownerInput : nameInput).current?.focus();
  }, [active, focusField]);

  return (
    <form
      id={id}
      onSubmit={(event) => {
        event.preventDefault();
        if (!active || busy || needsSetup) return;
        const fields = new FormData(event.currentTarget);
        const payload: TeamRoomSetupInput = bindRepo
          ? { ...draft, ownerName: String(fields.get("owner") ?? "") }
          : {
              name: draft.name,
              goal: draft.goal,
              ownerName: String(fields.get("owner") ?? ""),
            };
        onSubmit(payload);
      }}
    >
      <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Field label={t("name")} htmlFor={`${id}-name`}>
          <Input
            ref={nameInput}
            id={`${id}-name`}
            value={draft.name}
            onChange={(event) => onChange({ ...draft, name: event.currentTarget.value })}
            required
            maxLength={100}
          />
        </Field>
        <Field label={t("owner")} htmlFor={`${id}-owner`}>
          <Input ref={ownerInput} id={`${id}-owner`} name="owner" required maxLength={80} />
        </Field>
        <Field label={t("goal")} htmlFor={`${id}-goal`} className="sm:col-span-2">
          <Textarea
            id={`${id}-goal`}
            value={draft.goal}
            onChange={(event) => onChange({ ...draft, goal: event.currentTarget.value })}
            required
            maxLength={12000}
            rows={2}
          />
        </Field>
        <div className="sm:col-span-2">
          <TeamPlannerSetupCard setupCode={setupCode} compact />
        </div>
        <label className="flex items-center gap-2 text-xs text-muted sm:col-span-2">
          <input
            type="checkbox"
            checked={bindRepo}
            onChange={(event) => {
              const next = event.target.checked;
              setBindRepo(next);
              if (!next) onChange({ name: draft.name, goal: draft.goal });
            }}
          />
          {t("bindRepository")}
        </label>
        {bindRepo && (
          <>
            <TeamRepoDiscoveryPanel
              draft={draft}
              setupCode={setupCode}
              disabled={busy}
              onChange={onChange}
            />
            <Field label={t("repository")} htmlFor={`${id}-repository`} className="sm:col-span-2">
              <Input
                id={`${id}-repository`}
                value={draft.repository ?? ""}
                onChange={(event) =>
                  onChange({
                    ...draft,
                    repository: event.currentTarget.value,
                    baseRevision: undefined,
                  })
                }
                type="url"
                required
                maxLength={500}
                placeholder={EXAMPLE_REPOSITORY_URL}
              />
            </Field>
            {teamHost ? (
              <p className="text-xs text-muted sm:col-span-2">
                {t(draft.baseRevision ? "templateRevision" : "automaticRevision")}
              </p>
            ) : (
              <Field label={t("baseRevision")} htmlFor={`${id}-base`} className="sm:col-span-2">
                <Input
                  id={`${id}-base`}
                  value={draft.baseRevision ?? ""}
                  onChange={(event) =>
                    onChange({ ...draft, baseRevision: event.currentTarget.value })
                  }
                  required
                  pattern="[a-f0-9]{40}"
                  maxLength={40}
                  placeholder={t("basePlaceholder")}
                  className="font-mono"
                />
              </Field>
            )}
          </>
        )}
        {additionalRepositories.length > 0 && (
          <div className="grid min-w-0 gap-2 rounded-xl border border-border p-3 text-sm sm:col-span-2">
            <p className="font-medium">{t("template.repositories")}</p>
            <ul className="grid max-h-28 gap-1 overflow-auto wrap-anywhere text-xs text-muted">
              {additionalRepositories.map((entry) => (
                <li key={entry.repository}>
                  {entry.name} · {entry.repository}
                </li>
              ))}
            </ul>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="justify-self-start"
              onClick={() => onChange(project)}
            >
              {t("template.removeRepositories")}
            </Button>
          </div>
        )}
        {needsSetup && (
          <p role="status" className="text-sm text-muted sm:col-span-2">
            {t("setupRequired")}
          </p>
        )}
        {error ? (
          <p role="alert" className="text-sm text-danger sm:col-span-2">
            {errorMessage}
          </p>
        ) : null}
      </fieldset>
    </form>
  );
}
