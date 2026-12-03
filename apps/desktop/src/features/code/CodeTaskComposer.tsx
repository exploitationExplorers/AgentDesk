import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRight, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Task } from "@agentdesk/shared";
import { Button } from "@agentdesk/ui";
import { codeApi, type CodeSource } from "./api";

type CodeTaskComposerProps = {
  source: CodeSource;
  onCreated: (task: Task) => void;
  onClose: () => void;
};

export function CodeTaskComposer({ source, onCreated, onClose }: CodeTaskComposerProps) {
  const { t } = useTranslation("code");
  const [goal, setGoal] = useState("");
  const [projectId, setProjectId] = useState("");
  const [projectPath, setProjectPath] = useState("");
  const projects = useQuery({
    queryKey: ["code-projects", source],
    queryFn: codeApi(source).projects,
  });
  const create = useMutation({
    mutationFn: () => {
      const project = projects.data?.find((candidate) => candidate.id === projectId);
      if (!project) throw new Error(t("newTask.projectRequired"));
      const trimmedGoal = goal.trim();
      return codeApi(source).create(trimmedGoal, trimmedGoal, project.path);
    },
    onSuccess: onCreated,
  });
  const addProject = useMutation({
    mutationFn: () => codeApi(source).addProject(projectPath.trim()),
    onSuccess: async (project) => {
      await projects.refetch();
      setProjectId(project.id);
      setProjectPath("");
    },
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (projectId && goal.trim()) create.mutate();
      }}
      className="mx-auto w-full max-w-2xl rounded-2xl border bg-surface p-6 shadow-sm"
    >
      <div className="mb-5 flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold">{t("newTask.title")}</h2>
          <p className="mt-1 text-xs text-muted">{t("newTask.description")}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("newTask.close")}
          className="rounded-lg p-2 hover:bg-surface-2"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <label className="block text-xs font-medium">
        {t("newTask.project")}
        <select
          aria-label={t("newTask.projectLabel")}
          value={projectId}
          onChange={(event) => setProjectId(event.target.value)}
          className="mt-2 block w-full rounded-lg border bg-bg px-3 py-2 text-sm"
        >
          <option value="">{t("newTask.projectPlaceholder")}</option>
          {projects.data?.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name} · {project.path}
            </option>
          ))}
        </select>
      </label>
      {projects.error && (
        <p role="alert" className="mt-2 text-xs text-danger">
          {projects.error.message}
        </p>
      )}
      {projects.data?.length === 0 && (
        <p className="mt-2 text-xs text-muted">{t("newTask.emptyProjects")}</p>
      )}
      <details
        className="mt-3 text-xs text-muted"
        open={projects.data?.length === 0 ? true : undefined}
      >
        <summary className="cursor-pointer">{t("newTask.addProjectSummary")}</summary>
        <div className="mt-2 flex gap-2">
          <input
            aria-label={t("newTask.projectPath")}
            value={projectPath}
            onChange={(event) => setProjectPath(event.target.value)}
            placeholder={t("newTask.projectPathPlaceholder")}
            className="min-w-0 flex-1 rounded-lg border bg-bg px-3 py-2 font-mono"
          />
          <Button
            type="button"
            size="sm"
            disabled={!projectPath.trim()}
            loading={addProject.isPending}
            onClick={() => addProject.mutate()}
          >
            {t("newTask.addProject")}
          </Button>
        </div>
        {addProject.error && (
          <p role="alert" className="mt-2 text-danger">
            {addProject.error.message}
          </p>
        )}
      </details>
      <label className="mt-4 block text-xs font-medium">
        {t("newTask.goal")}
        <textarea
          aria-label={t("newTask.goal")}
          value={goal}
          onChange={(event) => setGoal(event.target.value)}
          placeholder={t("newTask.goalPlaceholder")}
          rows={4}
          className="mt-2 w-full resize-y rounded-lg border bg-bg p-3 text-sm leading-relaxed"
        />
      </label>
      {create.error && (
        <p role="alert" className="mt-2 text-danger">
          {create.error.message}
        </p>
      )}
      <div className="mt-4 flex items-center justify-between gap-4">
        <span className="text-xs text-subtle">{t("newTask.approvalHint")}</span>
        <Button
          type="submit"
          variant="primary"
          loading={create.isPending}
          disabled={!projectId || !goal.trim()}
        >
          {t("newTask.submit")} <ArrowRight className="ml-1 h-4 w-4" />
        </Button>
      </div>
    </form>
  );
}
