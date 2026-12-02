import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Bot, FolderGit2, Plus, RefreshCw, Search, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Project } from "@agentdesk/shared";
import {
  Button,
  Card,
  EmptyState,
  Input,
  PageHeader,
  PageMetrics,
  PageSurface,
  Segmented,
  Spinner,
} from "@agentdesk/ui";
import { PaginatedGrid } from "../../components/PaginatedGrid";
import { api } from "../../lib/api";
import { timeAgo } from "../../lib/format";
import { AiCommitDialog } from "./commit/AiCommitDialog";
import { AddProjectDialog } from "./import/AddProjectDialog";
import { ProjectInsights } from "./ProjectInsights";
import { ProjectKnowledge } from "./ProjectKnowledge";
import { ProjectCard } from "./repository/ProjectCard";
import { ProjectDrawer } from "./repository/ProjectDrawer";
import { countProjects, filterProjects, type ProjectFilter } from "./repository/project-list";
import { StarredRepositories } from "./starred/StarredRepositories";

const emptyProjects: Project[] = [];

export function ProjectsPage() {
  const { t, i18n } = useTranslation("projects");
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { data: projects = emptyProjects, isLoading } = useQuery({
    queryKey: ["projects"],
    queryFn: api.projects,
  });
  const sessions = useQuery({
    queryKey: ["claude-sessions", "all"],
    queryFn: () => api.claudeSessions(),
  });
  const [filter, setFilter] = useState<ProjectFilter>("all");
  const [view, setView] = useState<"local" | "starred">("local");
  const [query, setQuery] = useState("");
  const [openedProjectId, setOpenedProjectId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [commitProjectId, setCommitProjectId] = useState<string | null>(null);
  const [insightsProjectId, setInsightsProjectId] = useState<string | null>(null);
  const [knowledgeProject, setKnowledgeProject] = useState<Project | null>(null);
  const scan = useMutation({
    mutationFn: api.scanProjects,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      // The Sidecar refreshes stars asynchronously after a scan.
      window.setTimeout(() => {
        void queryClient.invalidateQueries({ queryKey: ["projects"] });
      }, 4_000);
    },
  });

  useEffect(() => {
    let cancelled = false;
    void api
      .refreshProjectStars()
      .then((result) => {
        if (!cancelled && result.updated > 0) {
          void queryClient.invalidateQueries({ queryKey: ["projects"] });
        }
      })
      .catch(() => {
        // Repository browsing still works when remote metadata is unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, [queryClient]);

  const counts = useMemo(() => countProjects(projects), [projects]);
  const visible = useMemo(() => filterProjects(projects, filter, query), [projects, filter, query]);
  const opened = projects.find((project) => project.id === openedProjectId);
  const aiCommitProject = projects.find((project) => project.id === commitProjectId);

  return (
    <PageSurface>
      <PageHeader
        icon={<FolderGit2 className="h-5 w-5" />}
        title={t("page.title")}
        description={t("page.description")}
        actions={
          <>
            <Button
              variant="secondary"
              disabled={projects.length === 0}
              onClick={() => setInsightsProjectId(projects[0]?.id ?? null)}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {t("page.insights")}
            </Button>
            <Button variant="ghost" onClick={() => setAdding(true)}>
              <Plus className="h-3.5 w-3.5" />
              {t("page.add")}
            </Button>
            <Button variant="primary" loading={scan.isPending} onClick={() => scan.mutate()}>
              <RefreshCw className="h-3.5 w-3.5" />
              {t("page.scan")}
            </Button>
          </>
        }
      />
      {scan.error ? (
        <div className="mb-4 rounded-xl border border-warning/40 bg-warning/10 px-4 py-2.5 text-[12.5px] text-warning">
          {scan.error.message}
          <button
            type="button"
            className="ml-2 underline"
            onClick={() => void navigate({ to: "/settings", search: { tab: "general" } })}
          >
            {t("page.settings")}
          </button>
        </div>
      ) : null}
      {scan.data ? (
        <p className="mb-4 text-[12.5px] text-muted">
          {t("page.found", { count: scan.data.found })}
        </p>
      ) : null}

      <PageMetrics
        items={[
          {
            label: t("page.localProjects"),
            value: isLoading ? "—" : projects.length,
            detail: t("page.localDetail"),
          },
          {
            label: t("page.attention"),
            value: isLoading ? "—" : counts.attention,
            detail: t("page.attentionDetail"),
          },
          {
            label: t("page.clean"),
            value: isLoading ? "—" : projects.length - counts.attention,
            detail: t("page.cleanDetail"),
          },
        ]}
      />
      <div className="ad-page-toolbar">
        <Segmented
          label={t("page.source")}
          value={view}
          onChange={setView}
          options={[
            { value: "local", label: t("page.local") },
            { value: "starred", label: t("page.starred") },
          ]}
        />
        {view === "local" ? (
          <div className="relative ml-auto w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle" />
            <Input
              aria-label={t("page.search")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("page.searchPlaceholder")}
              className="bg-surface pl-8"
            />
          </div>
        ) : null}
      </div>
      {view === "local" ? (
        <div className="ad-page-toolbar">
          <Segmented
            label={t("page.filter")}
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: t("page.all", { count: counts.all }) },
              { value: "attention", label: t("page.attentionCount", { count: counts.attention }) },
              { value: "github", label: `GitHub ${counts.github}` },
              { value: "gitee", label: `Gitee ${counts.gitee}` },
              { value: "gitlab", label: `GitLab ${counts.gitlab}` },
            ]}
          />
          <span className="ml-auto text-xs tabular-nums text-subtle" role="status">
            {t("page.visible", { count: visible.length })}
          </span>
        </div>
      ) : null}

      {view === "starred" ? (
        <StarredRepositories />
      ) : isLoading ? (
        <Spinner />
      ) : visible.length ? (
        <PaginatedGrid
          key={JSON.stringify([query, filter])}
          items={visible}
          itemKey={(project) => project.id}
          label={t("page.list")}
          className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3"
        >
          {(project) => (
            <ProjectCard
              project={project}
              onOpen={() => setOpenedProjectId(project.id)}
              onAiCommit={() => setCommitProjectId(project.id)}
            />
          )}
        </PaginatedGrid>
      ) : (
        <EmptyState
          icon={<FolderGit2 className="h-6 w-6" />}
          title={projects.length ? t("page.noMatch") : t("page.empty")}
          description={projects.length ? t("page.noMatchDetail") : t("page.emptyDetail")}
          action={
            projects.length ? (
              <Button
                onClick={() => {
                  setQuery("");
                  setFilter("all");
                }}
              >
                {t("page.reset")}
              </Button>
            ) : (
              <Button
                onClick={() => void navigate({ to: "/settings", search: { tab: "general" } })}
              >
                {t("page.addFolder")}
              </Button>
            )
          }
        />
      )}

      {view === "local" && sessions.data?.length ? (
        <section className="mt-10">
          <h2 className="mb-3 flex items-center gap-2 text-[14px] font-semibold">
            <Bot className="h-4 w-4 text-muted" />
            {t("page.recentSessions")}
          </h2>
          <Card>
            {sessions.data.slice(0, 8).map((session) => (
              <div
                key={session.id}
                className="flex items-center gap-3 border-b px-4 py-2.5 text-[12.5px] last:border-b-0"
              >
                <span className="truncate">{session.title}</span>
                <span className="ml-auto hidden max-w-[40%] truncate font-mono text-[11px] text-subtle sm:block">
                  {session.projectPath}
                </span>
                <span className="shrink-0 text-[11px] text-subtle">
                  {timeAgo(session.updatedAt, i18n.resolvedLanguage)}
                </span>
              </div>
            ))}
          </Card>
        </section>
      ) : null}
      {opened ? (
        <ProjectDrawer
          project={opened}
          onClose={() => setOpenedProjectId(null)}
          onAiCommit={() => setCommitProjectId(opened.id)}
          onKnowledge={() => {
            setKnowledgeProject(opened);
            setOpenedProjectId(null);
          }}
          onInsights={() => {
            setInsightsProjectId(opened.id);
            setOpenedProjectId(null);
          }}
        />
      ) : null}
      {adding ? <AddProjectDialog open onOpenChange={setAdding} /> : null}
      {knowledgeProject ? (
        <ProjectKnowledge
          key={knowledgeProject.id}
          project={knowledgeProject}
          onClose={() => setKnowledgeProject(null)}
        />
      ) : null}
      {insightsProjectId ? (
        <ProjectInsights
          projects={projects}
          initialProjectId={insightsProjectId}
          onClose={() => setInsightsProjectId(null)}
        />
      ) : null}
      {aiCommitProject ? (
        <AiCommitDialog
          project={aiCommitProject}
          open
          onOpenChange={(open) => !open && setCommitProjectId(null)}
        />
      ) : null}
    </PageSurface>
  );
}
