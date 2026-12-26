import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Dialog } from "@agentdesk/ui";
import { AtlasImport, type TeamAtlas } from "@agentdesk/shared";

export function AtlasImportDialog({
  data,
  busy,
  error,
  close,
  save,
}: {
  data: TeamAtlas;
  busy: boolean;
  error: string;
  close: () => void;
  save: (value: AtlasImport) => void;
}) {
  const { t } = useTranslation("team");
  const [format, change] = useState<AtlasImport["format"]>("markdown");
  const [content, setContent] = useState("");
  const [invalid, flag] = useState(false);
  const [source, setSource] = useState("");
  const [baseline] = useState(data.sources);
  const known = baseline.find((s) => s.source === source.trim());
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
      title={t("graph.add")}
      description={t("graph.hint")}
      closeLabel={t("page.close")}
      className="ba-dialog"
    >
      <form
        className="ba-form"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          const result = AtlasImport.safeParse({
            environment: data.environment,
            topic: form.get("topic"),
            format,
            content,
            source,
            expectedRevision: known?.revision ?? 0,
            ...(format === "repository" ? { commit: form.get("commit") } : {}),
          });
          flag(!result.success);
          if (result.success) save(result.data);
        }}
      >
        <label>
          {t("graph.format")}
          <select
            value={format}
            onChange={(e) => {
              change(AtlasImport.shape.format.parse(e.target.value));
              setContent("");
            }}
          >
            {AtlasImport.shape.format.options.map((key) => (
              <option value={key} key={key}>
                {t(`graph.${key}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("graph.source")}
          <input
            name="source"
            list="ba-sources"
            required
            maxLength={100}
            value={source}
            onChange={(e) => setSource(e.target.value)}
          />
        </label>
        <datalist id="ba-sources">
          {baseline
            .filter((s) => s.format === format)
            .map((s) => (
              <option key={s.id} value={s.source} />
            ))}
        </datalist>
        <label>
          {t("graph.topic")}
          <input
            name="topic"
            required
            maxLength={100}
            key={known?.id}
            defaultValue={known?.topic}
            readOnly={!!known}
          />
        </label>
        {format === "repository" && (
          <label>
            {t("graph.commit")}
            <input name="commit" required pattern="[a-f0-9]{40}" />
          </label>
        )}
        <label>
          {t("graph.file")}
          <input
            type="file"
            key={format}
            accept={
              format === "openapi"
                ? ".json"
                : format === "markdown"
                  ? ".md,.txt"
                  : ".ts,.tsx,.js,.vue,.txt"
            }
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setContent("");
              if (file.size > 60000) return flag(true);
              try {
                const text = await file.text();
                setContent(text);
                flag(false);
                if (!source) setSource(file.name);
              } catch {
                flag(true);
              }
            }}
          />
        </label>
        <label>
          {t("graph.content")}
          <textarea
            name="content"
            required
            rows={6}
            maxLength={30000}
            placeholder={t(`graph.example_${format}`)}
            value={content}
            onChange={(e) => setContent(e.target.value)}
          />
        </label>
        {(invalid || error) && <p role="alert">{invalid ? t("graph.invalid") : error}</p>}
        <button type="submit" className="ba-primary" disabled={busy}>
          {t("graph.submit")}
        </button>
      </form>
    </Dialog>
  );
}
