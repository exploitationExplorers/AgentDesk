import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Github, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { GitAccount } from "@agentdesk/shared";
import { Badge, Button, Card, Field, Input, Select } from "@agentdesk/ui";
import { api } from "../../lib/api";

export function GitAccountsTab() {
  const { t } = useTranslation("settings");
  const fieldId = useId();
  const platformId = `${fieldId}-platform`;
  const hostId = `${fieldId}-host`;
  const tokenId = `${fieldId}-token`;
  const queryClient = useQueryClient();
  const { data: accounts = [] } = useQuery({
    queryKey: ["git-accounts"],
    queryFn: api.gitAccounts,
  });
  const [form, setForm] = useState<{
    platform: GitAccount["platform"];
    host: string;
    token: string;
  }>({ platform: "github", host: "", token: "" });
  const save = useMutation({
    mutationFn: () =>
      api.saveGitAccount({
        platform: form.platform,
        host: form.host || undefined,
        token: form.token || undefined,
      }),
    onSuccess: () => {
      setForm((current) => ({ ...current, token: "", host: "" }));
      void queryClient.invalidateQueries({ queryKey: ["git-accounts"] });
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteGitAccount(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["git-accounts"] }),
  });

  return (
    <div className="grid gap-5">
      <p className="text-sm text-muted">{t("git.description")}</p>
      {accounts.length ? (
        <Card>
          {accounts.map((account) => (
            <div
              key={`${account.platform}:${account.host}`}
              className="flex flex-wrap items-center gap-3 border-b px-4 py-3 last:border-b-0"
            >
              <Github className="size-4 text-muted" />
              <span className="text-sm font-medium capitalize">{account.platform}</span>
              <span className="break-all font-mono text-xs text-subtle">{account.host}</span>
              <Badge tone={account.hasToken ? "success" : "warning"}>
                {account.hasToken ? t("git.configured") : t("git.missingToken")}
              </Badge>
              <Button
                size="icon"
                variant="ghost"
                className="ml-auto"
                onClick={() => remove.mutate(`${account.platform}:${account.host.toLowerCase()}`)}
                aria-label={t("git.remove", { platform: account.platform, host: account.host })}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          ))}
        </Card>
      ) : null}
      <Card className="p-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[140px_minmax(0,1fr)]">
          <Field label={t("git.platform")} htmlFor={platformId}>
            <Select
              id={platformId}
              value={form.platform}
              onChange={(event) => {
                const platform = GitAccount.shape.platform.safeParse(event.target.value);
                if (platform.success) setForm({ ...form, platform: platform.data });
              }}
            >
              <option value="github">GitHub</option>
              <option value="gitee">Gitee</option>
              <option value="gitlab">{t("git.selfHosted")}</option>
            </Select>
          </Field>
          <Field
            label={t("git.host")}
            htmlFor={hostId}
            hint={t(form.platform === "gitlab" ? "git.hostExample" : "git.defaultHost")}
          >
            <Input
              id={hostId}
              value={form.host}
              onChange={(e) => setForm({ ...form, host: e.target.value })}
              placeholder={
                form.platform === "gitlab"
                  ? t("git.gitlabPlaceholder")
                  : form.platform === "gitee"
                    ? "gitee.com"
                    : "github.com"
              }
            />
          </Field>
          <Field
            label={t("git.token")}
            htmlFor={tokenId}
            hint={t(`git.tokenHelp.${form.platform}`)}
            className="sm:col-span-2"
          >
            <Input
              id={tokenId}
              type="password"
              value={form.token}
              onChange={(e) => setForm({ ...form, token: e.target.value })}
            />
          </Field>
        </div>
        <div className="mt-4 flex items-center gap-3">
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {t("git.save")}
          </Button>
          {save.error ? <span className="text-xs text-danger">{save.error.message}</span> : null}
        </div>
      </Card>
    </div>
  );
}
