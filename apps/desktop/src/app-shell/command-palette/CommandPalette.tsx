import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Command } from "cmdk";
import { Code2, Play, Rocket, Terminal } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import { toast } from "../../lib/toast";
import { useUi } from "../../stores/ui";
import { PaletteItem } from "./PaletteItem";
import { paletteNavigation } from "./palette-navigation";

const groupClass =
  "px-1 text-[11px] text-subtle [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5";
const MAX_PROJECT_RESULTS = 30;

export function CommandPalette() {
  const open = useUi((state) => state.paletteOpen);
  const setOpen = useUi((state) => state.setPaletteOpen);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      if ((!event.ctrlKey && !event.metaKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      setOpen(!useUi.getState().paletteOpen);
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [setOpen]);

  return open ? <PaletteDialog onClose={() => setOpen(false)} /> : null;
}

function PaletteDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation("workbench");
  const navigate = useNavigate();

  return (
    <Command.Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      label={t("palette.label")}
      overlayClassName="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px]"
      contentClassName="lb-glass lb-glass-elevated fixed left-1/2 top-[18%] z-50 w-[min(620px,92vw)] -translate-x-1/2 overflow-hidden rounded-2xl motion-safe:animate-fade-in"
    >
      <Command.Input
        placeholder={t("palette.placeholder")}
        className="h-12 w-full border-b bg-transparent px-4 text-[14px] text-fg outline-none placeholder:text-subtle"
      />
      <Command.List className="max-h-[min(420px,65dvh)] overflow-y-auto p-2">
        <Command.Empty className="px-3 py-6 text-center text-[13px] text-subtle">
          {t("palette.empty")}
        </Command.Empty>
        <Command.Group heading={t("navigation.label")} className={groupClass}>
          {paletteNavigation.map(({ labelKey, icon, ...destination }) => (
            <PaletteItem
              key={destination.to}
              value={`page:${destination.to}`}
              label={t(labelKey)}
              icon={icon}
              onSelect={() => {
                onClose();
                void navigate(destination);
              }}
            />
          ))}
        </Command.Group>
        <ResourceResults onSelect={onClose} />
      </Command.List>
    </Command.Dialog>
  );
}

function ResourceResults({ onSelect }: { onSelect: () => void }) {
  const { t } = useTranslation("workbench");
  const navigate = useNavigate();
  const { data: projects } = useQuery({ queryKey: ["projects"], queryFn: api.projects });
  const { data: workflows } = useQuery({ queryKey: ["workflows"], queryFn: api.workflows });
  const { data: recipes } = useQuery({ queryKey: ["recipes"], queryFn: api.recipes });
  const projectResults = projects?.slice(0, MAX_PROJECT_RESULTS) ?? [];

  function launchProject(projectId: string, target: "cursor" | "claude") {
    onSelect();
    void api.launchProject(projectId, target).catch(() => {
      toast(t("palette.launchFailed"), { tone: "danger" });
    });
  }

  async function runRecipe(recipeId: string) {
    onSelect();
    try {
      await api.runRecipe(recipeId);
    } catch {
      toast(t("palette.deployFailed"), { tone: "danger" });
      return;
    }
    await navigate({ to: "/deploy" });
  }

  return (
    <>
      {projectResults.length > 0 ? (
        <>
          <Command.Group heading={t("palette.cursor")} className={groupClass}>
            {projectResults.map((project) => (
              <PaletteItem
                key={project.id}
                value={`cursor:${project.id}`}
                label={project.name}
                hint={project.platform}
                icon={Code2}
                onSelect={() => launchProject(project.id, "cursor")}
              />
            ))}
          </Command.Group>
          <Command.Group heading={t("palette.claude")} className={groupClass}>
            {projectResults.map((project) => (
              <PaletteItem
                key={project.id}
                value={`claude:${project.id}`}
                label={t("palette.claudeProject", { name: project.name })}
                icon={Terminal}
                onSelect={() => launchProject(project.id, "claude")}
              />
            ))}
          </Command.Group>
        </>
      ) : null}
      {recipes?.length ? (
        <Command.Group heading={t("navigation.deploy")} className={groupClass}>
          {recipes.map((recipe) => (
            <PaletteItem
              key={recipe.id}
              value={`recipe:${recipe.id}`}
              label={t("palette.deployProject", { name: recipe.name })}
              icon={Rocket}
              onSelect={() => void runRecipe(recipe.id)}
            />
          ))}
        </Command.Group>
      ) : null}
      {workflows?.length ? (
        <Command.Group heading={t("navigation.workflows")} className={groupClass}>
          {workflows.map((workflow) => (
            <PaletteItem
              key={workflow.id}
              value={`workflow:${workflow.id}`}
              label={workflow.name}
              icon={Play}
              onSelect={() => {
                onSelect();
                void navigate({ to: "/workflows/$id", params: { id: workflow.id } });
              }}
            />
          ))}
        </Command.Group>
      ) : null}
    </>
  );
}
