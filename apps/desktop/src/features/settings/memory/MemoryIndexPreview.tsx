import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Card, Field, Select, Spinner } from "@agentdesk/ui";
import { api } from "../../../lib/api";

export function MemoryIndexPreview({
  allowReplay,
  onProposed,
}: {
  allowReplay: boolean;
  onProposed: () => void;
}) {
  const { t } = useTranslation("settings");
  const scopeId = useId();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [workspace, setWorkspace] = useState("");
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects, enabled: open });
  const index = useQuery({
    queryKey: ["memories", "index", workspace],
    queryFn: () => api.memoryIndex(workspace || undefined),
    enabled: open,
    refetchInterval: open ? 15_000 : false,
  });
  const replay = useMutation({
    mutationFn: api.replayMemory,
    onSuccess: (result) => {
      if (result.proposed) {
        void client.invalidateQueries({ queryKey: ["memories"] });
        onProposed();
      }
    },
  });
  return (
    <Card className="p-5">
      <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer text-sm font-semibold">
          {t("memory.index.title")}
        </summary>
        {open ? (
          <div className="mt-4 grid gap-3">
            <Field label={t("memory.index.scope")} htmlFor={scopeId}>
              <Select
                id={scopeId}
                value={workspace}
                disabled={replay.isPending}
                onChange={(event) => {
                  setWorkspace(event.target.value);
                  replay.reset();
                }}
              >
                <option value="">{t("memory.index.user")}</option>
                {projects.data?.map((project) => (
                  <option key={project.id} value={project.path}>
                    {t("memory.index.project", { project: project.name })}
                  </option>
                ))}
              </Select>
            </Field>
            {workspace ? (
              <div className="grid gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!allowReplay}
                    loading={replay.isPending}
                    onClick={() => replay.mutate(workspace)}
                  >
                    {t("memory.index.replay")}
                  </Button>
                  <p className="text-xs text-subtle">
                    {allowReplay
                      ? t("memory.index.replayDescription")
                      : t("memory.index.replayDisabled")}
                  </p>
                </div>
                {replay.isSuccess ? (
                  <p role="status" className="text-xs text-subtle">
                    {t("memory.index.reviewed", replay.data)}
                  </p>
                ) : null}
                {replay.isError ? (
                  <p role="alert" className="text-xs text-danger">
                    {replay.error.message}
                  </p>
                ) : null}
              </div>
            ) : null}
            {projects.isError ? (
              <p role="alert" className="text-xs text-danger">
                {projects.error.message}
              </p>
            ) : null}
            {index.isPending ? <Spinner /> : null}
            {index.isError ? (
              <p role="alert" className="text-xs text-danger">
                {index.error.message}
              </p>
            ) : null}
            {index.data ? (
              <>
                <p className="text-xs text-subtle">
                  {t(index.data.truncated ? "memory.index.truncated" : "memory.index.count", {
                    count: index.data.count,
                  })}
                </p>
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border p-3 text-xs leading-6">
                  {index.data.markdown}
                </pre>
              </>
            ) : null}
          </div>
        ) : null}
      </details>
    </Card>
  );
}
