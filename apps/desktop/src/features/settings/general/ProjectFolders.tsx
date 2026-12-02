import { useMutation } from "@tanstack/react-query";
import { Button } from "@agentdesk/ui";
import { Folder, FolderPlus, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { api } from "../../../lib/api";
import { normalizeFolder, presentFolder } from "../../../lib/paths";
import { toast } from "../../../lib/toast";

export function ProjectFolders({
  folders,
  busy,
  onChange,
}: {
  folders: string[];
  busy: boolean;
  onChange: (folders: string[], added: boolean) => void;
}) {
  const { t } = useTranslation("settings");
  const pick = useMutation({
    mutationFn: async () => {
      const picked = await api.pickProjectDirectory();
      return picked.path ? normalizeFolder(picked.path) : null;
    },
    onSuccess: (path) => {
      if (!path) return;
      if (folders.some((folder) => normalizeFolder(folder) === path)) {
        toast(t("folders.duplicate"));
        return;
      }
      onChange([...folders, path], true);
    },
    onError: (error: Error) =>
      toast(error.message || t("folders.pickerFailed"), { tone: "danger" }),
  });

  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-3">
        <h4 className="text-[12px] font-medium text-muted">{t("folders.title")}</h4>
        <Button
          size="sm"
          variant="secondary"
          loading={pick.isPending}
          disabled={busy}
          onClick={() => pick.mutate()}
        >
          <FolderPlus className="size-3.5" />
          {t("folders.add")}
        </Button>
      </div>
      <p className="mb-3 text-[11.5px] leading-5 text-subtle">{t("folders.description")}</p>
      {folders.length ? (
        <ul className="overflow-hidden rounded-xl border" aria-label={t("folders.title")}>
          {folders.map((folder) => {
            const { name, location } = presentFolder(folder);
            return (
              <li
                key={folder}
                className="flex items-center gap-3 border-b px-3 py-2.5 last:border-b-0"
              >
                <Folder className="size-4 shrink-0 text-muted" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium">{name}</p>
                  {location ? (
                    <p className="truncate text-[11.5px] text-subtle" title={folder}>
                      {location}
                    </p>
                  ) : null}
                </div>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t("folders.remove", { name })}
                  disabled={busy}
                  onClick={() =>
                    onChange(
                      folders.filter((item) => item !== folder),
                      false,
                    )
                  }
                >
                  <X className="size-3.5" />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="rounded-xl border border-dashed px-4 py-6 text-center">
          <p className="text-[13px] font-medium">{t("folders.empty")}</p>
          <p className="mt-1 text-[12.5px] text-muted">{t("folders.emptyDescription")}</p>
        </div>
      )}
    </div>
  );
}
