import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList,
} from "@agentdesk/ui";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Code2, Play, Rocket, Terminal } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import { toast } from "../../lib/toast";
import { useUi } from "../../stores/ui";
import { PaletteItem } from "./PaletteItem";
import { paletteNavigation } from "./palette-navigation";

const groupClass = "px-1 text-[11px] text-subtle";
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
    <CommandDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      label={t("palette.label")}
    >
      <CommandInput placeholder={t("palette.placeholder")} />
      <CommandList>
        <CommandEmpty>{t("palette.empty")}</CommandEmpty>
        <CommandGroup heading={t("navigation.label")} className={groupClass}>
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
        </CommandGroup>
        <ResourceResults onSelect={onClose} />
      </CommandList>
    </CommandDialog>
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
          <CommandGroup heading={t("palette.cursor")} className={groupClass}>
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
          </CommandGroup>
          <CommandGroup heading={t("palette.claude")} className={groupClass}>
            {projectResults.map((project) => (
              <PaletteItem
                key={project.id}
                value={`claude:${project.id}`}
                label={t("palette.claudeProject", { name: project.name })}
                icon={Terminal}
                onSelect={() => launchProject(project.id, "claude")}
              />
            ))}
          </CommandGroup>
        </>
      ) : null}
      {recipes?.length ? (
        <CommandGroup heading={t("navigation.deploy")} className={groupClass}>
          {recipes.map((recipe) => (
            <PaletteItem
              key={recipe.id}
              value={`recipe:${recipe.id}`}
              label={t("palette.deployProject", { name: recipe.name })}
              icon={Rocket}
              onSelect={() => void runRecipe(recipe.id)}
            />
          ))}
        </CommandGroup>
      ) : null}
      {workflows?.length ? (
        <CommandGroup heading={t("navigation.workflows")} className={groupClass}>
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
        </CommandGroup>
      ) : null}
    </>
  );
}
