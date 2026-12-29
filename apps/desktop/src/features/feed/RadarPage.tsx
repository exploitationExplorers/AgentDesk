import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  BookOpen,
  Clock3,
  ExternalLink,
  GitCommitHorizontal,
  Plus,
  Radar,
  RefreshCw,
  Sparkles,
  Star,
  TrendingUp,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RADAR_LIMIT, RadarRepo, type RadarProject } from "@agentdesk/shared";
import { Badge, Button, Card, Input, PageHeader, PageSurface, Spinner } from "@agentdesk/ui";
import { radarApi, radarError } from "./radar-api";
import { StudyDraft, type StudySource } from "./StudyDraft";

const suggestions = ["openai/codex", "earendil-works/pi", "deepseek-ai/deepseek-harness"];
const watchKey = ["feed", "radar", "watch"];
type Study = (source: StudySource) => void;

function RepoLink({ repo }: { repo: string }) {
  return (
    <a
      className="min-w-0 font-semibold text-fg [overflow-wrap:anywhere] hover:text-brand"
      href={`https://github.com/${repo}`}
      target="_blank"
      rel="noreferrer"
    >
      {repo} <ExternalLink className="inline size-3 text-subtle" />
    </a>
  );
}

function ProjectUpdates({
  project,
  study,
  unwatch,
  disabled,
}: {
  project: RadarProject;
  study: Study;
  unwatch: () => void;
  disabled: boolean;
}) {
  const { t, i18n } = useTranslation("radar");
  const { repo, insight, commits, issue, checkedAt } = project;
  const evidence = commits[insight?.evidence ?? 0];
  return (
    <Card className="min-w-0 p-4">
      <div className="flex items-center justify-between gap-2 text-sm">
        <RepoLink repo={repo} />
        <Button variant="ghost" size="sm" onClick={unwatch} disabled={disabled}>
          {t("unwatch")}
        </Button>
      </div>
      {checkedAt && (
        <p className="mt-1 text-xs text-muted">
          {t("checked", { time: new Date(checkedAt).toLocaleString(i18n.language) })}
        </p>
      )}
      {issue && (
        <p role="alert" className="mt-3 text-xs text-warning">
          {t(`issues.${issue}`)}
        </p>
      )}
      {insight && (
        <div className="my-3 rounded-xl border border-brand/20 bg-gradient-to-br from-brand/10 to-brand/5 p-3 shadow-sm backdrop-blur-md">
          <div className="mb-1 flex flex-wrap items-center gap-2 text-xs font-medium text-brand">
            <Sparkles className="size-3.5" />
            {t("summary")}
            {insight.topic && <Badge tone="brand">{t(`topic.${insight.topic}`)}</Badge>}
          </div>
          <p className="text-[13px] leading-6 [overflow-wrap:anywhere]">
            {i18n.resolvedLanguage === "en" ? insight.summaryEn : insight.summaryZh}
          </p>
        </div>
      )}
      {!commits.length && !issue && (
        <p className="my-3 text-[13px] text-muted">{t(checkedAt ? "quiet" : "pending")}</p>
      )}
      {commits.length > 0 && (
        <details className="my-3">
          <summary className="cursor-pointer text-xs text-muted hover:text-fg">
            {t("commits", { count: commits.length })}
          </summary>
          {commits.map((commit) => (
            <div key={commit.sha} className="mt-2 flex items-center justify-between gap-2 text-xs">
              <a
                className="min-w-0 [overflow-wrap:anywhere] hover:text-brand"
                href={`https://github.com/${repo}/commit/${commit.sha}`}
                target="_blank"
                rel="noreferrer"
              >
                <GitCommitHorizontal className="mr-1 inline size-4 text-subtle" />
                <span className="font-mono text-brand">{commit.sha.slice(0, 7)}</span>{" "}
                {commit.title}
              </a>
              <Button size="sm" variant="ghost" onClick={() => study({ repo, commit })}>
                {t("study.action")}
              </Button>
            </div>
          ))}
        </details>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        {evidence && (
          <a
            href={`https://github.com/${repo}/commit/${evidence.sha}`}
            target="_blank"
            rel="noreferrer"
            className="text-xs text-brand hover:underline"
          >
            {t("source")} · {evidence.sha.slice(0, 7)} ↗
          </a>
        )}
        <Button size="sm" onClick={() => study({ repo, commit: evidence, topic: insight?.topic })}>
          <BookOpen className="size-3.5" />
          {t("study.action")}
        </Button>
      </div>
    </Card>
  );
}

function Weekly({
  study,
  watch,
  watched,
  disabled,
}: {
  study: Study;
  watch: (repo: string) => void;
  watched: (repo: string) => boolean;
  disabled: boolean;
}) {
  const { t, i18n } = useTranslation("radar");
  const [board, setBoard] = useState<"weekly" | "trending">("weekly");
  const weekly = useQuery({
    queryKey: ["feed", "radar", board],
    queryFn: radarApi[board],
    staleTime: 900_000,
    retry: false,
  });
  return (
    <Card className="min-w-0 p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <TrendingUp className="size-4 text-brand" />
        {t(board)}
      </h2>
      <div className="my-3 inline-flex gap-1 rounded-xl border border-border p-1">
        {(["weekly", "trending"] as const).map((key) => (
          <Button
            key={key}
            size="sm"
            variant={key === board ? "primary" : "ghost"}
            aria-pressed={board === key}
            onClick={() => setBoard(key)}
          >
            {t(key === "weekly" ? "newTab" : "trendingTab")}
          </Button>
        ))}
      </div>
      <p className="mt-1 text-xs leading-5 text-muted">
        {t(board === "weekly" ? "method" : "trendingMethod")}
      </p>
      {weekly.data && (
        <p className="mb-2 text-xs text-subtle">
          {t("checked", { time: new Date(weekly.data.asOf).toLocaleString(i18n.language) })}
        </p>
      )}
      {weekly.isLoading && <Spinner />}
      {weekly.error && (
        <div role="alert" className="mt-3 text-xs text-warning">
          {t(radarError(weekly.error))}{" "}
          <Button size="sm" loading={weekly.isFetching} onClick={() => void weekly.refetch()}>
            {t("retry")}
          </Button>
        </div>
      )}
      {weekly.data?.items.length === 0 && (
        <p className="py-4 text-sm text-muted">{t("emptyWeekly")}</p>
      )}
      <ol>
        {weekly.data?.items.map((item, index) => (
          <li key={item.repo} className="flex gap-3 border-t py-3 last:pb-0">
            <span className="pt-0.5 font-mono text-xs text-brand">
              {String(index + 1).padStart(2, "0")}
            </span>
            <div className="min-w-0 flex-1 text-[13px]">
              <RepoLink repo={item.repo} />
              <p className="mt-1 line-clamp-2 text-xs leading-5 text-muted [overflow-wrap:anywhere]">
                {item.description}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                <Star className="size-3.5 text-warning" />
                {item.stars.toLocaleString(i18n.language)}{" "}
                {item.gained !== undefined && (
                  <span className="text-success">
                    {t("gained", { amount: item.gained.toLocaleString(i18n.language) })}
                  </span>
                )}
                <span className="mr-auto max-w-28 truncate">{item.language}</span>
                <Button size="sm" variant="ghost" onClick={() => study({ repo: item.repo })}>
                  {t("study.action")}
                </Button>
                <Button
                  size="sm"
                  disabled={disabled || watched(item.repo)}
                  onClick={() => watch(item.repo)}
                >
                  {t(watched(item.repo) ? "watching" : "watch")}
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}

export function RadarPage() {
  const { t } = useTranslation("radar");
  const client = useQueryClient();
  const [source, study] = useState<StudySource | null>(null);
  const [input, setInput] = useState("");
  const [invalid, setInvalid] = useState(false);
  const state = useQuery({
    queryKey: watchKey,
    queryFn: radarApi.read,
    refetchInterval: 60_000,
    retry: false,
  });
  const reload = () => client.invalidateQueries({ queryKey: watchKey });
  const refresh = useMutation({ mutationFn: radarApi.refresh, onSettled: reload });
  const change = useMutation({
    mutationFn: radarApi.watch,
    onSettled: reload,
    onSuccess: (_, action) => {
      if (action.watching && input.trim().toLowerCase() === action.repo.toLowerCase()) setInput("");
    },
  });
  const projects = state.data?.projects ?? [];
  const watched = (repo: string) =>
    projects.some((p) => p.repo.toLowerCase() === repo.toLowerCase());
  const busy = change.isPending || !state.data;
  function watch(repo: string) {
    change.reset();
    const parsed = RadarRepo.safeParse(repo);
    setInvalid(!parsed.success);
    if (parsed.success) change.mutate({ repo: parsed.data, watching: true });
  }
  const error = change.error ?? refresh.error ?? state.error;
  return (
    <PageSurface>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <>
            <Button variant="ghost" asChild>
              <Link to="/settings" search={{ tab: "general" }}>
                <Clock3 className="size-4" />
                {t("daily", { time: state.data?.schedule ?? "—" })}
              </Link>
            </Button>
            <Button
              variant="primary"
              disabled={!projects.length || busy}
              loading={refresh.isPending}
              onClick={() => refresh.mutate()}
            >
              <RefreshCw className="size-3.5" />
              {t("refresh")}
            </Button>
          </>
        }
      />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <section className="grid min-w-0 gap-3">
          <Card className="ad-glow min-w-0 p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Radar className="size-4 text-brand" />
              {t("tracked")}
              <Badge>
                {projects.length} / {RADAR_LIMIT}
              </Badge>
            </h2>
            <p className="mt-2 text-xs leading-5 text-muted">{t("privacy")}</p>
            <form
              className="my-3 flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                watch(input.trim());
              }}
            >
              <Input
                className="min-w-0"
                aria-label={t("repo")}
                placeholder={t("placeholder")}
                value={input}
                maxLength={140}
                disabled={busy}
                onChange={(event) => {
                  setInput(event.target.value);
                  setInvalid(false);
                  change.reset();
                }}
              />
              <Button
                type="submit"
                loading={change.isPending}
                disabled={busy || !input.trim() || watched(input.trim())}
              >
                <Plus className="size-4" />
                {t(watched(input.trim()) ? "watching" : "watch")}
              </Button>
            </form>
            <div className="flex flex-wrap gap-1.5">
              {suggestions
                .filter((repo) => !watched(repo))
                .map((repo) => (
                  <Button
                    key={repo}
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => watch(repo)}
                  >
                    <Plus className="size-3" />
                    {repo}
                  </Button>
                ))}
            </div>
            {(invalid || error) && (
              <p role="alert" className="mt-3 text-xs text-warning">
                {t(invalid ? "issues.invalid" : radarError(error))}{" "}
                {state.error && (
                  <Button size="sm" onClick={() => void state.refetch()}>
                    {t("retry")}
                  </Button>
                )}
              </p>
            )}
          </Card>
          {state.isLoading && <Spinner />}
          {state.data && !projects.length && (
            <div className="rounded-2xl border border-dashed p-6">
              <h3 className="font-semibold">{t("empty")}</h3>
              <p className="my-2 text-[13px] leading-6 text-muted">{t("emptyHint")}</p>
              <div className="flex flex-wrap gap-2">
                {(["worktree", "memory", "docs", "review"] as const).map((topic) => (
                  <Badge key={topic} tone="brand">
                    {t(`topic.${topic}`)}
                  </Badge>
                ))}
              </div>
            </div>
          )}
          {projects.map((project) => (
            <ProjectUpdates
              key={project.repo}
              project={project}
              study={study}
              disabled={busy}
              unwatch={() => change.mutate({ repo: project.repo, watching: false })}
            />
          ))}
        </section>
        <Weekly study={study} watch={watch} watched={watched} disabled={busy} />
      </div>
      {source && <StudyDraft source={source} close={() => study(null)} />}
    </PageSurface>
  );
}
