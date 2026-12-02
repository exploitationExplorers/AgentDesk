import type { GitPlatform, Project } from "@agentdesk/shared";

export type ProjectFilter = "all" | "attention" | GitPlatform;

function needsAttention(project: Project): boolean {
  return project.dirtyFiles > 0 || project.ahead > 0 || project.behind > 0;
}

export function countProjects(projects: readonly Project[]): Record<ProjectFilter, number> {
  const counts = {
    all: projects.length,
    attention: 0,
    github: 0,
    gitee: 0,
    gitlab: 0,
    unknown: 0,
  };
  for (const project of projects) {
    counts[project.platform]++;
    if (needsAttention(project)) counts.attention++;
  }
  return counts;
}

export function filterProjects(
  projects: readonly Project[],
  filter: ProjectFilter,
  query: string,
): Project[] {
  const search = query.toLowerCase();
  return projects.filter((project) => {
    const text = `${project.name} ${project.owner ?? ""} ${project.path}`;
    if (search && !text.toLowerCase().includes(search)) return false;
    if (filter === "all") return true;
    if (filter === "attention") return needsAttention(project);
    return project.platform === filter;
  });
}
