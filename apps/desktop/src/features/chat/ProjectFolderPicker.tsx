import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderGit2, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { Project } from "@agentdesk/shared";
import { GlassFolder, GlassSurface, cn } from "@agentdesk/ui";
import { api } from "../../lib/api";
import { toast } from "../../lib/toast";
import { AnchoredPortal } from "./AnchoredPortal";

export type ComposerProject = Pick<Project, "id" | "name" | "path">;

export function ProjectFolderPicker({
  projectId,
  projectName,
  onProjectChange,
  disabled,
}: {
  projectId?: string | null;
  projectName?: string | null;
  onProjectChange?: (project: ComposerProject | null) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const portalRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const queryClient = useQueryClient();
  const [menuOpen, setMenuOpen] = useState(false);
  const [folderOpen, setFolderOpen] = useState(false);
  const [droppingId, setDroppingId] = useState<string | null>(null);
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects });
  const selected = projects.data?.find((project) => project.id === projectId);
  const label = selected?.name ?? projectName ?? null;
  const close = (restoreFocus = false) => {
    setMenuOpen(false);
    setFolderOpen(false);
    if (restoreFocus) trigger.current?.focus();
  };
  const importLocal = useMutation({
    mutationFn: async () => {
      const picked = await api.pickProjectDirectory();
      if (!picked.path) return null;
      return api.addProject(picked.path);
    },
    onSuccess: (project) => {
      if (!project) return;
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      onProjectChange?.({ id: project.id, name: project.name, path: project.path });
      setDroppingId(project.id);
      setFolderOpen(true);
      toast("已导入并关联项目", { description: project.path, tone: "success" });
      window.setTimeout(() => setDroppingId(null), 1000);
    },
    onError: (error: Error) => toast(error.message || "导入失败", { tone: "danger" }),
  });

  useEffect(() => {
    if (!menuOpen) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (root.current?.contains(target) || portalRef.current?.contains(target)) return;
      close();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [menuOpen]);

  useEffect(() => {
    if (disabled) close();
  }, [disabled]);

  if (!onProjectChange) return null;

  return (
    <div ref={root} className="relative min-w-0">
      <div
        className={cn(
          "flex h-7.5 min-w-0 max-w-[150px] items-center rounded-full transition-colors",
          label ? "bg-surface-2/85 text-fg" : "text-muted",
          disabled && "opacity-50",
        )}
      >
        <button
          ref={trigger}
          type="button"
          aria-label="关联项目"
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? id : undefined}
          disabled={disabled}
          title={label ? `当前项目：${label}` : "关联项目目录"}
          onClick={() => (menuOpen ? close() : setMenuOpen(true))}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-1.5 rounded-full py-0 pl-2 text-xs font-medium hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-brand disabled:pointer-events-none",
            label ? "pr-1" : "pr-2",
          )}
        >
          <FolderGit2 className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{label ?? "项目"}</span>
        </button>
        {label ? (
          <button
            type="button"
            aria-label="取消关联项目"
            title="取消关联项目"
            disabled={disabled}
            className="mr-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-muted hover:bg-surface hover:text-fg focus-visible:outline-2 focus-visible:outline-brand disabled:pointer-events-none"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onProjectChange(null);
              close();
            }}
          >
            <X className="h-3 w-3" />
          </button>
        ) : null}
      </div>
      <AnchoredPortal open={menuOpen} anchorRef={root} width={360} gap={12} clip={false}>
        <div ref={portalRef}>
          <GlassSurface
            elevated
            id={id}
            role="dialog"
            aria-label="选择关联项目"
            className="lb-popover w-full origin-bottom-left overflow-visible rounded-2xl p-3"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                close(true);
              }
            }}
          >
            <div className="mb-2 flex items-center justify-between gap-2 px-1">
              <p className="text-[11px] font-medium text-subtle">选择项目关联当前对话</p>
              {projectId ? (
                <button
                  type="button"
                  className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-muted hover:bg-surface-2 hover:text-fg"
                  onClick={() => {
                    onProjectChange(null);
                    close(true);
                  }}
                >
                  <X className="h-3 w-3" />
                  清除
                </button>
              ) : null}
            </div>
            <div
              className={`flex justify-center overflow-visible pb-2 ${folderOpen ? "pt-24" : "pt-3"}`}
            >
              <GlassFolder
                label="Projects"
                scale={0.72}
                open={folderOpen}
                onOpenChange={setFolderOpen}
                selectedId={projectId}
                droppingId={droppingId}
                action="more"
                menuItems={[
                  {
                    id: "toggle",
                    label: folderOpen ? "收起项目" : "展开项目",
                    onSelect: () => setFolderOpen((value) => !value),
                  },
                  {
                    id: "import",
                    label: importLocal.isPending ? "正在选择目录…" : "导入本地目录",
                    onSelect: () => {
                      if (!importLocal.isPending) importLocal.mutate();
                    },
                  },
                ]}
                items={(projects.data ?? []).map((project) => ({
                  id: project.id,
                  name: project.name,
                  meta: project.branch ?? project.platform,
                }))}
                emptyText={projects.isLoading ? "正在加载项目…" : "暂无登记项目"}
                onSelect={(nextId) => {
                  const project = projects.data?.find((item) => item.id === nextId);
                  if (!project) return;
                  onProjectChange({ id: project.id, name: project.name, path: project.path });
                  close(true);
                }}
              />
            </div>
          </GlassSurface>
        </div>
      </AnchoredPortal>
    </div>
  );
}
