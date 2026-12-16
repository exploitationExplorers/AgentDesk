import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowDown, BookOpen, Bot, ExternalLink, Pin, RefreshCw, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { TeamProjectTemplate, type Project } from "@agentdesk/shared";
import { Badge, Button, Drawer } from "@agentdesk/ui";
import { api } from "../../../lib/api";
import { useUi } from "../../../stores/ui";
import { ProjectHistory } from "./ProjectHistory";
import { LaunchButtons, PlatformTag, StarBadge, platformName } from "./RepositoryControls";

export function ProjectDrawer({
  project,
  onClose,
  onAiCommit,
  onInsights,
  onKnowledge,
}: {
  project: Project;
  onClose: () => void;
  onAiCommit: () => void;
  onInsights: () => void;
  onKnowledge: () => void;
}) {
  const { t, i18n } = useTranslation("projects");
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const setChatPrefill = useUi((state) => state.setChatPrefill);
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["projects"] });
  const refresh = useMutation({
    mutationFn: () => api.refreshProject(project.id),
    onSuccess: invalidate,
  });
  const pull = useMutation({
    mutationFn: () => api.pullProject(project.id),
    onSuccess: invalidate,
  });
  const pin = useMutation({
    mutationFn: () => api.patchProject(project.id, { pinned: !project.pinned }),
    onSuccess: invalidate,
  });
  const webUrl =
    project.host && project.owner
      ? `https://${project.host}/${project.owner}/${project.repo}`
      : null;
  const template = TeamProjectTemplate.safeParse({
    version: 1,
    name: project.name,
    goal: project.name,
    repository: webUrl,
    baseRevision: project.lastCommit?.hash,
  });
  function exportTemplate() {
    if (!template.success) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(template.data, null, 2)], { type: "application/json" }),
    );
    link.download = "agentdesk-team.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  return (
    <Drawer
      open
      onOpenChange={(open) => !open && onClose()}
      title={project.name}
      width={600}
      closeLabel={t("common.close")}
      lang={i18n.resolvedLanguage}
    >
      <div className="grid gap-6">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <PlatformTag platform={project.platform} />
            <StarBadge project={project} />
            {project.branch ? <Badge>{project.branch}</Badge> : null}
            <span className="truncate font-mono text-[11.5px] text-subtle">{project.path}</span>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <LaunchButtons project={project} size="md" />
            {template.success && (
              <Button variant="secondary" title={t("drawer.exportHint")} onClick={exportTemplate}>
                {t("drawer.exportTeam")}
              </Button>
            )}
            <Button variant="secondary" onClick={onKnowledge}>
              <BookOpen className="h-3.5 w-3.5" />
              {t("drawer.knowledge")}
            </Button>
            <Button variant="secondary" onClick={onInsights}>
              <Sparkles className="h-3.5 w-3.5" />
              {t("drawer.insights")}
            </Button>
            <Button variant="primary" onClick={onAiCommit}>
              <Sparkles className="h-3.5 w-3.5" />
              {t("drawer.commit")}
            </Button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              variant="ghost"
              size="sm"
              loading={refresh.isPending}
              onClick={() => refresh.mutate()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {t("drawer.refresh")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              loading={pull.isPending}
              onClick={() => pull.mutate()}
            >
              <ArrowDown className="h-3.5 w-3.5" />
              git pull
            </Button>
            <Button variant="ghost" size="sm" onClick={() => pin.mutate()}>
              <Pin className="h-3.5 w-3.5" />
              {project.pinned ? t("drawer.unpin") : t("drawer.pin")}
            </Button>
            {webUrl ? (
              <Button variant="ghost" size="sm" asChild>
                <a href={webUrl} target="_blank" rel="noreferrer">
                  <ExternalLink className="h-3.5 w-3.5" />
                  {t("drawer.openPlatform", {
                    platform:
                      project.platform === "unknown"
                        ? t("repository.local")
                        : platformName[project.platform],
                  })}
                </a>
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setChatPrefill({
                  message: t("drawer.reviewPrompt", { name: project.name }),
                  agent: "project",
                });
                void navigate({ to: "/", search: {} });
              }}
            >
              <Bot className="h-3.5 w-3.5" />
              {t("drawer.askBot")}
            </Button>
          </div>
          {pull.data ? (
            <pre className="mt-2 rounded-lg bg-surface-2 p-2 font-mono text-[11.5px] text-muted">
              {pull.data.output}
            </pre>
          ) : null}
          {pull.error ? <p className="mt-2 text-[12px] text-danger">{pull.error.message}</p> : null}
        </div>

        <ProjectHistory project={project} />
      </div>
    </Drawer>
  );
}
