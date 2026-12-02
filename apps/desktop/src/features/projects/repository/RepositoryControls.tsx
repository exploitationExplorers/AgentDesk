import { useMutation } from "@tanstack/react-query";
import { Bot, Code2, FolderOpen, Star, Terminal, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { GitPlatform, LaunchTarget, Project } from "@agentdesk/shared";
import { Button, Tooltip, cn } from "@agentdesk/ui";
import { api } from "../../../lib/api";
import { compactNumber } from "../../../lib/format";

export function StarBadge({ project }: { project: Project }) {
  const { t } = useTranslation("projects");
  if (project.stars == null) return null;
  if (project.platform !== "github" && project.platform !== "gitee") return null;
  const gained =
    project.prevStars != null && project.stars > project.prevStars
      ? project.stars - project.prevStars
      : 0;
  return (
    <Tooltip
      content={
        gained
          ? t("repository.starsGained", { gained, stars: project.stars })
          : t("repository.stars", {
              platform: platformName[project.platform],
              stars: project.stars,
            })
      }
      side="top"
    >
      <span
        className={cn(
          "inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium",
          gained ? "bg-warning/15 text-warning" : "bg-surface-2 text-muted",
        )}
      >
        <Star className={cn("h-3 w-3", gained ? "fill-warning" : "")} />
        {compactNumber(project.stars)}
        {gained ? <span className="ml-0.5">+{gained}</span> : null}
      </span>
    </Tooltip>
  );
}

export const platformName = {
  github: "GitHub",
  gitee: "Gitee",
  gitlab: "GitLab",
} satisfies Record<Exclude<GitPlatform, "unknown">, string>;

const platformStyle = {
  github: "bg-fg text-bg",
  gitee: "bg-danger/10 text-danger",
  gitlab: "bg-warning/10 text-warning",
  unknown: "bg-surface-2 text-muted",
} satisfies Record<GitPlatform, string>;

export function PlatformTag({ platform }: { platform: GitPlatform }) {
  const { t } = useTranslation("projects");
  const label = platform === "unknown" ? t("repository.local") : platformName[platform];
  return (
    <span
      className={cn(
        "rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold",
        platformStyle[platform],
      )}
    >
      {label}
    </span>
  );
}

export function LaunchButtons({ project, size = "sm" }: { project: Project; size?: "sm" | "md" }) {
  const { t } = useTranslation("projects");
  const launch = useMutation({
    mutationFn: (target: LaunchTarget) => api.launchProject(project.id, target),
  });
  const items: Array<{ target: LaunchTarget; label: string; icon: LucideIcon }> = [
    { target: "cursor", label: "Cursor", icon: Code2 },
    { target: "claude", label: "Claude Code", icon: Bot },
    { target: "terminal", label: t("repository.terminal"), icon: Terminal },
    { target: "explorer", label: t("repository.folder"), icon: FolderOpen },
  ];
  return (
    <div className="flex items-center gap-1">
      {items.map((launcher) =>
        size === "md" ? (
          <Button
            key={launcher.target}
            variant="secondary"
            onClick={() => launch.mutate(launcher.target)}
          >
            <launcher.icon className="h-3.5 w-3.5" />
            {launcher.label}
          </Button>
        ) : (
          <Tooltip
            key={launcher.target}
            content={t("repository.openWith", { app: launcher.label })}
            side="top"
          >
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                launch.mutate(launcher.target);
              }}
              className="grid h-7 w-7 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"
              aria-label={launcher.label}
            >
              <launcher.icon className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
        ),
      )}
    </div>
  );
}
