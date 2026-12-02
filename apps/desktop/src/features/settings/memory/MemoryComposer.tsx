import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { MemoryKind } from "@agentdesk/shared";
import { Button, Card, Field, Select, Textarea } from "@agentdesk/ui";
import { api } from "../../../lib/api";

export function MemoryComposer({
  onSaved,
  onCancel,
}: {
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation("settings");
  const id = useId();
  const client = useQueryClient();
  const [text, setText] = useState("");
  const [kind, setKind] = useState<MemoryKind>("preference");
  const create = useMutation({
    mutationFn: () => api.createMemory({ text: text.trim(), kind }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["memories"] });
      onSaved();
    },
  });
  return (
    <Card className="grid gap-4 p-5">
      <h3 className="text-sm font-semibold">{t("memory.create.title")}</h3>
      <p className="text-xs leading-6 text-muted">{t("memory.create.description")}</p>
      <Field label={t("memory.create.kind")} htmlFor={`${id}-kind`}>
        <Select
          id={`${id}-kind`}
          value={kind}
          disabled={create.isPending}
          onChange={(event) => {
            const selected = MemoryKind.safeParse(event.target.value);
            if (selected.success) setKind(selected.data);
          }}
        >
          {MemoryKind.options.map((value) => (
            <option key={value} value={value}>
              {t(`memory.kind.${value}`)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t("memory.create.content")} htmlFor={`${id}-content`}>
        <Textarea
          id={`${id}-content`}
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={500}
          rows={3}
          disabled={create.isPending}
        />
      </Field>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="primary"
          loading={create.isPending}
          disabled={text.trim().length < 2}
          onClick={() => create.mutate()}
        >
          {t("memory.create.save")}
        </Button>
        <Button size="sm" variant="ghost" disabled={create.isPending} onClick={onCancel}>
          {t("memory.cancel")}
        </Button>
      </div>
      {create.isError ? (
        <p role="alert" className="text-xs text-danger">
          {t("memory.create.error", { detail: create.error.message })}
        </p>
      ) : null}
    </Card>
  );
}
