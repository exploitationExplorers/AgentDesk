import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TeamRecallRegressionBoard, TeamRecallRegressionInput } from "@agentdesk/shared";
import { Button, Input, Select } from "@agentdesk/ui";

type Props = {
  sources: TeamRecallRegressionBoard["sources"];
  busy: boolean;
  save: (input: TeamRecallRegressionInput) => void;
  cancel: () => void;
};

export function RecallCaseForm({ sources, busy, save, cancel }: Props) {
  const { t } = useTranslation("governance");
  const [query, setQuery] = useState("");
  const [entryId, setEntryId] = useState(sources[0]?.entryId);
  const [exclude, setExclude] = useState(false);
  const [consent, confirm] = useState(false);
  const source = sources.find((s) => s.entryId === entryId);
  const valid = source && query.trim().length >= 2 && consent && !busy;
  return (
    <form
      className="grid min-w-0 gap-3"
      onSubmit={(event) => {
        // The memory dialog can be portaled from the project conversation form.
        event.stopPropagation();
        event.preventDefault();
        if (valid && source)
          save({
            action: "save",
            query: query.trim(),
            entryId: source.entryId,
            expectedVersion: source.version,
            consent: true,
            expectation: exclude ? "exclude" : "include",
          });
      }}
    >
      <h3 className="font-semibold">{t("regressions.create")}</h3>
      <label className="grid min-w-0 gap-1">
        {t("regressions.question")}
        <Input
          maxLength={160}
          disabled={busy}
          placeholder={t("placeholder")}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            confirm(false);
          }}
        />
      </label>
      <p className="text-xs text-muted">{t("hint")}</p>
      <div className="grid gap-2 sm:grid-cols-[1fr_2fr]">
        <label className="grid min-w-0 gap-1">
          {t("regressions.rule")}
          <Select
            disabled={busy}
            value={exclude ? "exclude" : "include"}
            onChange={(e) => {
              setExclude(e.target.value === "exclude");
              confirm(false);
            }}
          >
            <option value="include">{t("regressions.include")}</option>
            <option value="exclude">{t("regressions.exclude")}</option>
          </Select>
        </label>
        <label className="grid min-w-0 gap-1">
          {t("regressions.source")}
          <Select
            className="min-w-0 max-w-full"
            disabled={busy}
            value={entryId}
            onChange={(e) => {
              setEntryId(e.target.value);
              confirm(false);
            }}
          >
            {sources.map((pin) => (
              <option key={pin.entryId} value={pin.entryId}>
                {t("version", pin)}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <label className="flex items-start gap-2 text-xs leading-5">
        <input
          type="checkbox"
          className="mt-1"
          disabled={busy}
          checked={consent}
          onChange={(e) => confirm(e.target.checked)}
        />
        {t("regressions.consent")}
      </label>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" disabled={busy} onClick={cancel}>
          {t("regressions.cancel")}
        </Button>
        <Button type="submit" variant="primary" disabled={!valid}>
          {t("regressions.save")}
        </Button>
      </div>
    </form>
  );
}
