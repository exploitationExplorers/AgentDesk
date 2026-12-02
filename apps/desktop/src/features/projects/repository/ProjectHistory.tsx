import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bot, GitCommitHorizontal, GitPullRequest } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Project } from "@agentdesk/shared";
import { Badge, Spinner } from "@agentdesk/ui";
import { api } from "../../../lib/api";
import { timeAgo } from "../../../lib/format";

export function ProjectHistory({ project }: { project: Project }) {
  return (
    <>
      <ProjectActivity project={project} />
      <ProjectCommits projectId={project.id} />
      <ProjectSessions projectId={project.id} />
    </>
  );
}

function ProjectActivity({ project }: { project: Project }) {
  const { t, i18n } = useTranslation("projects");
  const activity = useQuery({
    queryKey: ["project-activity", project.id],
    queryFn: () => api.projectActivity(project.id),
    retry: false,
  });
  return (
    <section>
      <h3 className="mb-2 flex items-center gap-2 text-[13px] font-semibold">
        <GitPullRequest className="h-4 w-4 text-muted" />
        {t("drawer.activity", {
          requestType: project.platform === "gitlab" ? "Merge Request" : "Pull Request",
        })}
      </h3>
      {activity.isLoading ? (
        <Spinner />
      ) : activity.error ? (
        <div className="rounded-xl border border-warning/35 bg-warning/10 px-3 py-2.5 text-[12.5px] text-warning">
          <p>{activity.error.message}</p>
          <Link to="/settings" search={{ tab: "git" }} className="mt-1.5 underline">
            {t("drawer.gitSettings")}
          </Link>
        </div>
      ) : activity.data?.length ? (
        <div className="grid gap-1">
          {activity.data.map((entry) => (
            <a
              key={`${entry.kind}-${entry.number}`}
              href={entry.url}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12.5px] hover:bg-surface-2"
            >
              <Badge tone={entry.kind === "issue" ? "neutral" : "brand"}>
                {entry.kind === "issue" ? "Issue" : entry.kind === "merge_request" ? "MR" : "PR"}
              </Badge>
              <span className="text-subtle">#{entry.number}</span>
              <span className="truncate">{entry.title}</span>
              <span className="ml-auto shrink-0 text-[11px] text-subtle">
                {timeAgo(entry.updatedAt, i18n.resolvedLanguage)}
              </span>
            </a>
          ))}
        </div>
      ) : (
        <p className="text-[12.5px] text-subtle">{t("drawer.emptyActivity")}</p>
      )}
    </section>
  );
}

function ProjectCommits({ projectId }: { projectId: string }) {
  const { t, i18n } = useTranslation("projects");
  const commits = useQuery({
    queryKey: ["project-commits", projectId],
    queryFn: () => api.projectCommits(projectId),
  });
  return (
    <section>
      <h3 className="mb-2 flex items-center gap-2 text-[13px] font-semibold">
        <GitCommitHorizontal className="h-4 w-4 text-muted" />
        {t("drawer.recentCommits")}
      </h3>
      <div className="grid gap-1">
        {(commits.data ?? []).map((commit) => (
          <div key={commit.hash} className="flex items-center gap-2 px-2 py-1 text-[12.5px]">
            <span className="font-mono text-[11px] text-subtle">{commit.hash.slice(0, 7)}</span>
            <span className="truncate">{commit.message}</span>
            <span className="ml-auto shrink-0 text-[11px] text-subtle">
              {commit.author} · {timeAgo(commit.date, i18n.resolvedLanguage)}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function ProjectSessions({ projectId }: { projectId: string }) {
  const { t, i18n } = useTranslation("projects");
  const sessions = useQuery({
    queryKey: ["claude-sessions", projectId],
    queryFn: () => api.claudeSessions(projectId),
  });
  return (
    <section>
      <h3 className="mb-2 flex items-center gap-2 text-[13px] font-semibold">
        <Bot className="h-4 w-4 text-muted" />
        {t("drawer.claudeSessions")}
      </h3>
      {sessions.data?.length ? (
        <div className="grid gap-1">
          {sessions.data.map((session) => (
            <div
              key={session.id}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12.5px]"
            >
              <span className="truncate">{session.title}</span>
              <span className="ml-auto shrink-0 text-[11px] text-subtle">
                {t("drawer.messageCount", { count: session.messageCount })} ·{" "}
                {timeAgo(session.updatedAt, i18n.resolvedLanguage)}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[12.5px] text-subtle">{t("drawer.emptySessions")}</p>
      )}
    </section>
  );
}
