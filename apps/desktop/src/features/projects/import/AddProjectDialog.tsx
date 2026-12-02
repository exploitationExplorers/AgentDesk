import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { FolderOpen } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Dialog, Field, Input, Segmented, Select, Spinner } from "@agentdesk/ui";
import { api } from "../../../lib/api";
import { presentFolder } from "../../../lib/paths";
import { toast } from "../../../lib/toast";
import { platformName } from "../repository/RepositoryControls";

export function AddProjectDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation("projects");
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [mode, setMode] = useState<"remote" | "path">("remote");
  const [platform, setPlatform] = useState<"github" | "gitee" | "gitlab">("gitee");
  const [repoId, setRepoId] = useState("");
  const [path, setPath] = useState("");
  const [filter, setFilter] = useState("");

  const accounts = useQuery({ queryKey: ["git-accounts"], queryFn: api.gitAccounts });
  const hasToken = (accounts.data ?? []).some(
    (account) => account.platform === platform && account.hasToken,
  );

  const remotes = useQuery({
    queryKey: ["remote-repos", platform],
    queryFn: () => api.listRemoteRepos(platform),
    enabled: open && mode === "remote" && hasToken,
  });

  const filtered = useMemo(() => {
    const list = remotes.data ?? [];
    const query = filter.trim().toLowerCase();
    if (!query) return list;
    return list.filter(
      (repository) =>
        repository.fullName.toLowerCase().includes(query) ||
        (repository.description ?? "").toLowerCase().includes(query),
    );
  }, [remotes.data, filter]);

  const selected = (remotes.data ?? []).find((repository) => repository.id === repoId);

  const importRemote = useMutation({
    mutationFn: () => {
      if (!selected) throw new Error(t("import.chooseRepo"));
      return api.importRemoteRepo({
        platform,
        cloneUrl: selected.cloneUrl,
        fullName: selected.fullName,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      void queryClient.invalidateQueries({ queryKey: ["remote-repos", platform] });
      onOpenChange(false);
    },
  });

  const addPath = useMutation({
    mutationFn: () => api.addProject(path),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      onOpenChange(false);
    },
  });
  const pickPath = useMutation({
    mutationFn: async () => {
      const picked = await api.pickProjectDirectory();
      return picked.path;
    },
    onSuccess: (picked) => {
      if (picked) setPath(picked);
    },
    onError: (error: Error) => toast(error.message || t("import.pickerFailed"), { tone: "danger" }),
  });

  const busy = importRemote.isPending || addPath.isPending;
  const err = importRemote.error?.message || addPath.error?.message || remotes.error?.message;
  const folder = path ? presentFolder(path) : null;

  return (
    <Dialog
      open={open}
      closeLabel={t("common.close")}
      lang={i18n.resolvedLanguage}
      onOpenChange={onOpenChange}
      title={t("import.title")}
      footer={
        mode === "remote" ? (
          <Button
            variant="primary"
            loading={importRemote.isPending}
            onClick={() => importRemote.mutate()}
            disabled={!selected || selected.imported || !hasToken}
          >
            {selected?.localPath
              ? t("import.linkLocal")
              : selected?.imported
                ? t("import.imported")
                : t("import.import")}
          </Button>
        ) : (
          <Button
            variant="primary"
            loading={addPath.isPending}
            onClick={() => addPath.mutate()}
            disabled={!path}
          >
            {t("import.add")}
          </Button>
        )
      }
    >
      <div className="grid gap-4">
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: "remote", label: t("import.remote") },
            { value: "path", label: t("import.local") },
          ]}
        />

        {mode === "remote" ? (
          <>
            <Field label={t("import.platform")}>
              <Select
                value={platform}
                onChange={(e) => {
                  setPlatform(e.target.value as "github" | "gitee" | "gitlab");
                  setRepoId("");
                }}
              >
                <option value="gitee">Gitee</option>
                <option value="github">GitHub</option>
                <option value="gitlab">GitLab</option>
              </Select>
            </Field>

            {!hasToken ? (
              <div className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2.5 text-[12.5px] text-warning">
                {t("import.missingToken", { platform: platformName[platform] })}
                <button
                  type="button"
                  className="ml-1 underline"
                  onClick={() => {
                    onOpenChange(false);
                    void navigate({ to: "/settings", search: { tab: "git" } });
                  }}
                >
                  {t("import.gitSettings")}
                </button>
                {t("import.tokenHelp")}
              </div>
            ) : remotes.isLoading ? (
              <Spinner />
            ) : (
              <>
                <Field label={t("import.filter")}>
                  <Input
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder={t("import.search")}
                    autoFocus
                  />
                </Field>
                <Field
                  label={t("import.select")}
                  hint={
                    selected?.localPath
                      ? t("import.linkHint", { path: selected.localPath })
                      : selected
                        ? t("import.cloneHint")
                        : undefined
                  }
                >
                  <Select
                    value={repoId}
                    onChange={(e) => setRepoId(e.target.value)}
                    disabled={busy || !filtered.length}
                  >
                    <option value="">
                      {filtered.length
                        ? t("import.count", { count: filtered.length })
                        : t("import.empty")}
                    </option>
                    {filtered.map((repository) => (
                      <option
                        key={repository.id}
                        value={repository.id}
                        disabled={repository.imported}
                      >
                        {repository.fullName}
                        {repository.private ? t("import.privateSuffix") : ""}
                        {repository.imported
                          ? t("import.importedSuffix")
                          : repository.localPath
                            ? t("import.localSuffix")
                            : ""}
                      </option>
                    ))}
                  </Select>
                </Field>
              </>
            )}
          </>
        ) : (
          <div className="grid gap-3">
            <p className="text-[12.5px] text-muted">{t("import.folderHint")}</p>
            {path ? (
              <div className="flex items-center gap-3 rounded-xl border px-3 py-2.5">
                <FolderOpen className="h-4 w-4 shrink-0 text-muted" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium">{folder?.name}</p>
                  <p className="truncate text-[11.5px] text-subtle" title={path}>
                    {folder?.location || path}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  loading={pickPath.isPending}
                  onClick={() => pickPath.mutate()}
                >
                  {t("import.chooseAgain")}
                </Button>
              </div>
            ) : (
              <Button
                variant="secondary"
                className="justify-self-start"
                loading={pickPath.isPending}
                onClick={() => pickPath.mutate()}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                {t("import.chooseFolder")}
              </Button>
            )}
          </div>
        )}

        {err ? <p className="text-[12px] text-danger">{err}</p> : null}
      </div>
    </Dialog>
  );
}
