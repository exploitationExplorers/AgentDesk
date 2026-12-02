import { ArrowDown, ArrowUp, GitCommitHorizontal, Pin, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Project } from "@agentdesk/shared";
import { Badge, Card, Tooltip, cn } from "@agentdesk/ui";
import { timeAgo } from "../../../lib/format";
import { LaunchButtons, PlatformTag, StarBadge } from "./RepositoryControls";

export function ProjectCard({
  project,
  onOpen,
  onAiCommit,
}: {
  project: Project;
  onOpen: () => void;
  onAiCommit: () => void;
}) {
  const { t, i18n } = useTranslation("projects");
  const highlight = project.dirtyFiles > 0 || project.ahead > 0;
  const clean = !highlight && project.behind === 0;
  return (
    <Card className="group h-full cursor-pointer p-5" onClick={onOpen}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-[220px]">
          <div className="flex items-center gap-2">
            <PlatformTag platform={project.platform} />
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onOpen();
              }}
              className="truncate rounded text-left text-[14px] font-semibold"
              aria-label={t("card.open", { name: project.name })}
            >
              {project.name}
            </button>
            <StarBadge project={project} />
            {project.pinned ? <Pin className="h-3 w-3 text-brand" /> : null}
          </div>
          <p className="mt-1 truncate font-mono text-[11px] text-subtle">
            {project.owner ? `${project.owner}/${project.repo}` : project.path}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <Tooltip content={t("card.commitHelp")} side="top">
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onAiCommit();
              }}
              className={cn(
                "grid h-7 w-7 place-items-center rounded-lg hover:bg-brand/10",
                highlight ? "text-brand" : "text-muted hover:text-brand",
              )}
              aria-label={t("card.commit")}
            >
              <Sparkles className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
          <LaunchButtons project={project} />
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {project.branch ? <Badge>{project.branch}</Badge> : null}
        {project.dirtyFiles ? (
          <Badge tone="warning">{t("card.changed", { count: project.dirtyFiles })}</Badge>
        ) : null}
        {project.ahead ? (
          <Badge tone="info">
            <ArrowUp className="h-3 w-3" />
            {t("card.ahead", { count: project.ahead })}
          </Badge>
        ) : null}
        {project.behind ? (
          <Badge tone="danger">
            <ArrowDown className="h-3 w-3" />
            {t("card.behind", { count: project.behind })}
          </Badge>
        ) : null}
        {clean ? <Badge tone="success">{t("card.clean")}</Badge> : null}
      </div>
      {project.lastCommit ? (
        <p className="mt-3 flex items-center gap-1.5 truncate text-[12px] text-muted">
          <GitCommitHorizontal className="h-3.5 w-3.5 shrink-0 text-subtle" />
          <span className="truncate">{project.lastCommit.message}</span>
          <span className="ml-auto shrink-0 text-[11px] text-subtle">
            {timeAgo(project.lastCommit.date, i18n.resolvedLanguage)}
          </span>
        </p>
      ) : null}
    </Card>
  );
}
