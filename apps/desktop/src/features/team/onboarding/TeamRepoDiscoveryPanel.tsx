import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { GitBranch, Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import {
  TeamRepoDiscoveryInput,
  TeamRepoDiscoveryResult,
  TeamRoomRepositoryLimit,
  teamRepositoryKey,
  type TeamDiscoveredRepository,
  type TeamRepositoryInput,
} from "@agentdesk/shared";
import { TeamHttpError, teamErrorMessage, teamRequest } from "../team-api";
import type { TeamProjectDraft } from "../TeamProjectForm";

interface Props {
  draft: TeamProjectDraft;
  setupCode?: string;
  disabled: boolean;
  onChange: (draft: TeamProjectDraft) => void;
}

export function TeamRepoDiscoveryPanel({ draft, setupCode, disabled, onChange }: Props) {
  const { t } = useTranslation("team");
  const [profileUrl, setProfileUrl] = useState("");
  const [usePrivateToken, setUsePrivateToken] = useState(false);
  const [scanAccessible, setScanAccessible] = useState(false);
  const [accessToken, setAccessToken] = useState("");
  const [discovered, setDiscovered] = useState<TeamDiscoveredRepository[]>([]);
  const [manualName, setManualName] = useState("");
  const [manualUrl, setManualUrl] = useState("");
  const [manualSha, setManualSha] = useState("");

  const boundUrls = new Set(
    (draft.additionalRepositories ?? []).map((repo) => teamRepositoryKey(repo.repository)),
  );
  if (draft.repository) boundUrls.add(teamRepositoryKey(draft.repository));
  const bindingLimitReached = boundUrls.size >= TeamRoomRepositoryLimit;
  const selectedCount = discovered.filter((item) =>
    boundUrls.has(teamRepositoryKey(item.repository)),
  ).length;
  const headers = setupCode ? { "X-Team-Setup-Code": setupCode } : undefined;
  const discoveryInput = TeamRepoDiscoveryInput.safeParse({
    profileUrl,
    projectName: draft.name || undefined,
    projectGoal: draft.goal || undefined,
    accessToken: usePrivateToken && accessToken.trim() ? accessToken.trim() : undefined,
    scope: usePrivateToken && scanAccessible ? "accessible" : undefined,
  });

  const scan = useMutation({
    mutationFn: async () => {
      if (!discoveryInput.success) throw discoveryInput.error;
      const { data: input } = discoveryInput;
      const path = new URL(input.profileUrl).pathname.split("/").filter(Boolean);
      const manualSelection = input.scope === "accessible" && path.length === 1;
      const { items } = TeamRepoDiscoveryResult.parse(
        await teamRequest<unknown>(
          "/onboarding/discover-repos",
          undefined,
          input,
          undefined,
          headers,
        ),
      );
      return { items, manualSelection };
    },
    onSuccess: ({ items, manualSelection }) => {
      setDiscovered(items);
      setAccessToken("");
      if (manualSelection || !items[0]) return;
      const recommended = items.filter((item) => item.recommended);
      const additions = recommended.length > 0 ? recommended : [items[0]];
      onChange(mergeDiscoveredBindings(draft, additions));
    },
  });

  function addManualExtra() {
    if (!manualName.trim() || !manualUrl.trim() || !/^[a-f0-9]{40}$/.test(manualSha.trim())) return;
    const existing = draft.additionalRepositories ?? [];
    if (
      existing.length >= TeamRoomRepositoryLimit - 1 ||
      boundUrls.has(teamRepositoryKey(manualUrl.trim()))
    )
      return;
    onChange({
      ...draft,
      additionalRepositories: [
        ...existing,
        {
          name: manualName.trim().slice(0, 100),
          repository: manualUrl.trim(),
          baseRevision: manualSha.trim(),
        },
      ],
    });
    setManualName("");
    setManualUrl("");
    setManualSha("");
  }

  const discoveryError = scan.error;
  const lookupUnavailable =
    discoveryError instanceof TeamHttpError &&
    discoveryError.serverMessage === "TEAM_REPO_LOOKUP_UNAVAILABLE";

  return (
    <div
      data-testid="team-repo-discovery"
      className="space-y-3 rounded-xl border border-border bg-surface-2/50 p-3 text-xs sm:col-span-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-fg">
          <Sparkles size={14} className="text-brand" />
          {t("onboarding.repos.title")}
        </span>
        <span className="text-[11px] text-muted">{t("onboarding.repos.subtitle")}</span>
      </div>

      <div className="flex flex-wrap gap-2">
        <input
          type="url"
          disabled={disabled || scan.isPending}
          aria-label={t("onboarding.repos.profileUrlLabel")}
          placeholder={t("onboarding.repos.profileUrlPlaceholder")}
          value={profileUrl}
          onChange={(event) => setProfileUrl(event.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-1.5 font-mono text-xs text-fg"
        />
        <button
          type="button"
          disabled={
            disabled ||
            scan.isPending ||
            !discoveryInput.success ||
            (usePrivateToken && !accessToken.trim())
          }
          onClick={() => scan.mutate()}
          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-brand px-3 py-1.5 font-semibold text-white disabled:opacity-50"
        >
          {scan.isPending ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
          {t("onboarding.repos.scanAction")}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex items-center gap-1.5 text-[11px] text-muted">
          <input
            type="checkbox"
            checked={usePrivateToken}
            disabled={disabled || scan.isPending}
            onChange={(event) => {
              setUsePrivateToken(event.target.checked);
              if (!event.target.checked) {
                setAccessToken("");
                setScanAccessible(false);
              }
            }}
          />
          {t("onboarding.repos.privateTokenToggle")}
        </label>
        {usePrivateToken && (
          <input
            type="password"
            value={accessToken}
            autoComplete="off"
            disabled={disabled || scan.isPending}
            placeholder={t("onboarding.repos.privateTokenPlaceholder")}
            onChange={(event) => setAccessToken(event.target.value)}
            className="min-w-[220px] flex-1 rounded-lg border border-border bg-surface px-2.5 py-1 font-mono text-xs text-fg"
          />
        )}
      </div>

      {usePrivateToken && (
        <label className="flex items-center gap-1.5 text-[11px] text-muted">
          <input
            type="checkbox"
            checked={scanAccessible}
            disabled={disabled || scan.isPending}
            onChange={(event) => setScanAccessible(event.target.checked)}
          />
          {t("onboarding.repos.scanAccessible")}
        </label>
      )}

      {discoveryError && (
        <p role="alert" className="text-xs text-danger">
          {lookupUnavailable
            ? t("onboarding.repos.lookupUnavailable")
            : teamErrorMessage(discoveryError, t("onboarding.repos.scanError"))}
        </p>
      )}

      {scan.isSuccess && discovered.length === 0 && (
        <p role="status" className="text-muted">
          {t("onboarding.repos.noRepositories")}
        </p>
      )}

      {discovered.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] text-muted">
            {t("onboarding.repos.selectedSummary", {
              selected: selectedCount,
              total: discovered.length,
            })}
          </p>
          {bindingLimitReached && (
            <p className="text-muted">{t("onboarding.repos.bindingLimit")}</p>
          )}
          <ul className="max-h-56 space-y-1.5 overflow-auto pr-1">
            {discovered.map((item) => {
              const repositoryKey = teamRepositoryKey(item.repository);
              const checked = boundUrls.has(repositoryKey);
              return (
                <li
                  key={item.repository}
                  className={`flex items-start gap-2 rounded-lg border p-2 ${
                    checked ? "border-brand/50 bg-brand/10" : "border-border bg-surface/60"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabled || scan.isPending || (!checked && bindingLimitReached)}
                    aria-label={item.name}
                    onChange={(event) =>
                      onChange(
                        event.target.checked
                          ? mergeDiscoveredBindings(draft, [item])
                          : removeDiscoveredBinding(draft, repositoryKey),
                      )
                    }
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <GitBranch size={12} className="text-brand" />
                      <strong className="text-fg">{item.name}</strong>
                      <span className="rounded-full border border-border px-1.5 py-0.5 text-[10px]">
                        {t("onboarding.repos.matchScore", { score: item.score })}
                      </span>
                      <span className="rounded-full bg-brand/15 px-1.5 py-0.5 text-[10px] text-brand">
                        {item.suggestedRole}
                      </span>
                    </div>
                    <p className="truncate font-mono text-[11px] text-muted">
                      {item.repository} · {item.baseRevision.slice(0, 8)}
                    </p>
                    <p className="text-[11px] text-muted">{item.reason}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <details className="rounded-lg border border-border/70 bg-surface/40 p-2">
        <summary className="cursor-pointer font-medium text-fg">
          {t("onboarding.repos.manualAddToggle")}
        </summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <input
            placeholder={t("onboarding.repos.manualNamePlaceholder")}
            value={manualName}
            onChange={(event) => setManualName(event.target.value)}
            className="rounded-lg border border-border bg-surface px-2 py-1 text-xs text-fg"
          />
          <input
            type="url"
            placeholder={t("onboarding.repos.manualUrlPlaceholder")}
            value={manualUrl}
            onChange={(event) => setManualUrl(event.target.value)}
            className="rounded-lg border border-border bg-surface px-2 py-1 font-mono text-xs text-fg"
          />
          <div className="flex gap-1.5">
            <input
              placeholder={t("onboarding.repos.manualShaPlaceholder")}
              value={manualSha}
              maxLength={40}
              onChange={(event) => setManualSha(event.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-2 py-1 font-mono text-xs text-fg"
            />
            <button
              type="button"
              onClick={addManualExtra}
              disabled={
                !manualName.trim() || !manualUrl.trim() || !/^[a-f0-9]{40}$/.test(manualSha.trim())
              }
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface px-2 py-1 text-xs font-medium disabled:opacity-40"
            >
              <Plus size={12} />
            </button>
          </div>
        </div>
        {(draft.additionalRepositories ?? []).length > 0 && (
          <ul className="mt-2 space-y-1">
            {(draft.additionalRepositories ?? []).map((entry, idx) => (
              <li
                key={`${entry.repository}-${idx}`}
                className="flex items-center justify-between gap-2 rounded border border-border/60 px-2 py-1 text-[11px]"
              >
                <span className="truncate">
                  {entry.name} · <span className="font-mono text-muted">{entry.repository}</span>
                </span>
                <button
                  type="button"
                  aria-label={t("onboarding.repos.removeRepo")}
                  onClick={() =>
                    onChange({
                      ...draft,
                      additionalRepositories: (draft.additionalRepositories ?? []).filter(
                        (_, i) => i !== idx,
                      ),
                    })
                  }
                  className="text-muted hover:text-danger"
                >
                  <Trash2 size={12} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </details>
    </div>
  );
}

function discoveredBinding(item: TeamDiscoveredRepository): TeamRepositoryInput {
  return {
    name: `${item.suggestedRole} · ${item.name}`.slice(0, 100),
    repository: item.repository,
    baseRevision: item.baseRevision,
  };
}

function mergeDiscoveredBindings(
  draft: TeamProjectDraft,
  additions: TeamDiscoveredRepository[],
): TeamProjectDraft {
  const additionalRepositories = [...(draft.additionalRepositories ?? [])];
  const knownKeys = new Set(
    additionalRepositories.map((repo) => teamRepositoryKey(repo.repository)),
  );
  let { repository, baseRevision } = draft;
  for (const item of additions) {
    const key = teamRepositoryKey(item.repository);
    if (repository && key === teamRepositoryKey(repository)) {
      baseRevision ??= item.baseRevision;
    } else if (!knownKeys.has(key)) {
      if (!repository) {
        repository = item.repository;
        baseRevision = item.baseRevision;
      } else if (additionalRepositories.length < TeamRoomRepositoryLimit - 1) {
        additionalRepositories.push(discoveredBinding(item));
        knownKeys.add(key);
      }
    }
  }
  return { ...draft, repository, baseRevision, additionalRepositories };
}

function removeDiscoveredBinding(draft: TeamProjectDraft, repositoryKey: string): TeamProjectDraft {
  const remaining = (draft.additionalRepositories ?? []).filter(
    (repo) => teamRepositoryKey(repo.repository) !== repositoryKey,
  );
  if (!draft.repository || teamRepositoryKey(draft.repository) !== repositoryKey) {
    return { ...draft, additionalRepositories: remaining };
  }
  const [primary, ...additionalRepositories] = remaining;
  return {
    ...draft,
    repository: primary?.repository ?? "",
    baseRevision: primary?.baseRevision,
    additionalRepositories,
  };
}
