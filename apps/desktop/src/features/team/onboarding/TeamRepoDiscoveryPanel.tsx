import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { GitBranch, Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import {
  TeamRepoDiscoveryInput,
  TeamRepoDiscoveryResult,
  type TeamDiscoveredRepository,
  type TeamRepositoryInput,
} from "@agentdesk/shared";
import { teamErrorMessage, teamRequest } from "../team-api";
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
  const [accessToken, setAccessToken] = useState("");
  const [discovered, setDiscovered] = useState<TeamDiscoveredRepository[]>([]);
  const [selectedUrls, setSelectedUrls] = useState<Set<string>>(new Set());
  const [manualName, setManualName] = useState("");
  const [manualUrl, setManualUrl] = useState("");
  const [manualSha, setManualSha] = useState("");

  const headers = setupCode ? { "X-Team-Setup-Code": setupCode } : undefined;
  const validProfile = TeamRepoDiscoveryInput.safeParse({
    profileUrl,
    projectName: draft.name || undefined,
    projectGoal: draft.goal || undefined,
    accessToken: usePrivateToken && accessToken.trim() ? accessToken.trim() : undefined,
  });

  function syncDraftRepos(items: TeamDiscoveredRepository[], checked: Set<string>) {
    const picked = items.filter((item) => checked.has(item.repository));
    if (picked.length === 0) {
      onChange({
        ...draft,
        repository: "",
        baseRevision: undefined,
        additionalRepositories: [],
      });
      return;
    }
    const [primary, ...rest] = picked;
    if (!primary) return;
    const additionalRepositories: TeamRepositoryInput[] = rest.map((item) => ({
      name: `${item.suggestedRole} · ${item.name}`.slice(0, 100),
      repository: item.repository,
      baseRevision: item.baseRevision,
    }));
    onChange({
      ...draft,
      repository: primary.repository,
      baseRevision: primary.baseRevision,
      additionalRepositories,
    });
  }

  const scan = useMutation({
    mutationFn: async () =>
      TeamRepoDiscoveryResult.parse(
        await teamRequest<unknown>(
          "/onboarding/discover-repos",
          undefined,
          {
            profileUrl,
            projectName: draft.name || undefined,
            projectGoal: draft.goal || undefined,
            ...(usePrivateToken && accessToken.trim() ? { accessToken: accessToken.trim() } : {}),
          },
          undefined,
          headers,
        ),
      ),
    onSuccess: (result) => {
      setDiscovered(result.items);
      const nextChecked = new Set(
        result.items.filter((item) => item.recommended).map((item) => item.repository),
      );
      if (nextChecked.size === 0 && result.items[0]) {
        nextChecked.add(result.items[0].repository);
      }
      setSelectedUrls(nextChecked);
      syncDraftRepos(result.items, nextChecked);
    },
  });

  function addManualExtra() {
    if (!manualName.trim() || !manualUrl.trim() || !/^[a-f0-9]{40}$/.test(manualSha.trim())) return;
    const existing = draft.additionalRepositories ?? [];
    if (existing.length >= 19) return;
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
          disabled={disabled || scan.isPending || !validProfile.success}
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
            onChange={(event) => setUsePrivateToken(event.target.checked)}
          />
          {t("onboarding.repos.privateTokenToggle")}
        </label>
        {usePrivateToken && (
          <input
            type="password"
            value={accessToken}
            disabled={disabled || scan.isPending}
            placeholder={t("onboarding.repos.privateTokenPlaceholder")}
            onChange={(event) => setAccessToken(event.target.value)}
            className="min-w-[220px] flex-1 rounded-lg border border-border bg-surface px-2.5 py-1 font-mono text-xs text-fg"
          />
        )}
      </div>

      {scan.error && (
        <p role="alert" className="text-xs text-danger">
          {teamErrorMessage(scan.error, t("onboarding.repos.scanError"))}
        </p>
      )}

      {discovered.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] text-muted">
            {t("onboarding.repos.selectedSummary", {
              selected: selectedUrls.size,
              total: discovered.length,
            })}
          </p>
          <ul className="max-h-56 space-y-1.5 overflow-auto pr-1">
            {discovered.map((item) => {
              const checked = selectedUrls.has(item.repository);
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
                    aria-label={item.name}
                    onChange={(event) => {
                      const next = new Set(selectedUrls);
                      if (event.target.checked) next.add(item.repository);
                      else next.delete(item.repository);
                      setSelectedUrls(next);
                      syncDraftRepos(discovered, next);
                    }}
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
