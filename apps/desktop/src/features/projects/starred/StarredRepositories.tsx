import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Bot, ExternalLink, Search, Star } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { StarredRepo } from "@agentdesk/shared";
import { Badge, Button, Card, EmptyState, Input, Spinner } from "@agentdesk/ui";
import { PaginatedGrid } from "../../../components/PaginatedGrid";
import { api } from "../../../lib/api";
import { compactNumber, timeAgo } from "../../../lib/format";
import { toast } from "../../../lib/toast";
import { useUi } from "../../../stores/ui";
import { PlatformTag } from "../repository/RepositoryControls";

export function StarredRepositories() {
  const { t, i18n } = useTranslation("projects");
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { setChatPrefill } = useUi();
  const [query, setQuery] = useState("");
  const starred = useQuery({ queryKey: ["starred-repos"], queryFn: api.starredRepos });
  const clone = useMutation({
    mutationFn: (repo: StarredRepo) =>
      api.importRemoteRepo({
        platform: "github",
        cloneUrl: repo.cloneUrl,
        fullName: repo.fullName,
      }),
    onSuccess: (_project, repo) => {
      void queryClient.invalidateQueries({ queryKey: ["starred-repos"] });
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      toast(repo.localPath ? t("starred.linked") : t("starred.cloned"), {
        description: repo.fullName,
        tone: "success",
      });
    },
  });

  const visible = useMemo(() => {
    const list = starred.data ?? [];
    const normalizedQuery = query.trim().toLowerCase();
    if (!normalizedQuery) return list;
    return list.filter(
      (repo) =>
        repo.fullName.toLowerCase().includes(normalizedQuery) ||
        (repo.description ?? "").toLowerCase().includes(normalizedQuery) ||
        (repo.language ?? "").toLowerCase().includes(normalizedQuery),
    );
  }, [starred.data, query]);

  const explain = (repo: StarredRepo) => {
    const about = repo.description ? t("starred.about", { description: repo.description }) : "";
    setChatPrefill({
      agent: "research",
      message: t("starred.explainPrompt", { repository: repo.fullName, url: repo.htmlUrl, about }),
    });
    void navigate({ to: "/", search: {} });
  };

  return (
    <div>
      <p className="mb-4 text-[13px] text-muted">{t("starred.description")}</p>
      <div className="mb-5 flex justify-end">
        <div className="relative w-64">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("starred.search")}
            className="pl-8"
          />
        </div>
      </div>
      {starred.isLoading ? (
        <Spinner />
      ) : starred.error ? (
        <EmptyState
          icon={<Star className="h-6 w-6" />}
          title={t("starred.loadFailed")}
          description={starred.error.message}
          action={
            <Button
              variant="secondary"
              onClick={() => void navigate({ to: "/settings", search: { tab: "git" } })}
            >
              {t("starred.tokenSettings")}
            </Button>
          }
        />
      ) : visible.length ? (
        <PaginatedGrid
          key={query}
          items={visible}
          itemKey={(repo) => repo.id}
          label={t("starred.list")}
          className="grid gap-3 md:grid-cols-2 xl:grid-cols-3"
        >
          {(repo) => (
            <Card key={repo.id} className="flex flex-col p-4">
              <div className="flex items-center gap-2">
                <PlatformTag platform="github" />
                <p className="truncate text-[14px] font-semibold">{repo.name}</p>
                {repo.private ? <Badge>{t("starred.private")}</Badge> : null}
              </div>
              <p className="mt-1 truncate font-mono text-[11px] text-subtle">{repo.fullName}</p>
              <p className="mt-2 line-clamp-2 min-h-10 text-[12.5px] text-muted">
                {repo.description || t("starred.noDescription")}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {repo.language ? <Badge tone="brand">{repo.language}</Badge> : null}
                {repo.stars != null ? (
                  <span className="inline-flex items-center gap-0.5 text-[11.5px] text-muted">
                    <Star className="h-3 w-3" />
                    {compactNumber(repo.stars)}
                  </span>
                ) : null}
                {repo.imported ? <Badge tone="success">{t("starred.local")}</Badge> : null}
                {repo.updatedAt ? (
                  <span className="ml-auto text-[11px] text-subtle">
                    {timeAgo(repo.updatedAt, i18n.resolvedLanguage)}
                  </span>
                ) : null}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <Button variant="secondary" onClick={() => explain(repo)}>
                  <Bot className="h-3.5 w-3.5" />
                  {t("starred.explain")}
                </Button>
                <Button variant="ghost" onClick={() => window.open(repo.htmlUrl, "_blank")}>
                  <ExternalLink className="h-3.5 w-3.5" />
                  {t("starred.open")}
                </Button>
                <Button
                  variant="ghost"
                  loading={clone.isPending && clone.variables?.id === repo.id}
                  disabled={repo.imported || !repo.cloneUrl}
                  onClick={() => clone.mutate(repo)}
                >
                  {repo.imported
                    ? t("starred.imported")
                    : repo.localPath
                      ? t("starred.link")
                      : t("starred.clone")}
                </Button>
              </div>
            </Card>
          )}
        </PaginatedGrid>
      ) : (
        <EmptyState
          icon={<Star className="h-6 w-6" />}
          title={starred.data?.length ? t("starred.noMatch") : t("starred.empty")}
          description={t("starred.emptyDetail")}
        />
      )}
    </div>
  );
}
