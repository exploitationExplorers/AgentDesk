import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Card, Label, Select } from "@agentdesk/ui";
import { isDesktopLocale, setDesktopLocale } from "../../../i18n/i18n";

export function LanguageSetting() {
  const { t, i18n } = useTranslation("settings");
  const controlId = useId();
  const descriptionId = useId();

  return (
    <Card className="grid items-center gap-4 p-5 sm:grid-cols-[minmax(0,1fr)_12rem]">
      <div className="min-w-0">
        <Label htmlFor={controlId} className="text-sm font-semibold text-fg">
          {t("language.label")}
        </Label>
        <p id={descriptionId} className="text-xs leading-5 text-muted">
          {t("language.description")}
        </p>
      </div>
      <Select
        id={controlId}
        aria-describedby={descriptionId}
        value={i18n.resolvedLanguage}
        onChange={(event) => {
          const locale = event.target.value;
          if (isDesktopLocale(locale)) void setDesktopLocale(locale);
        }}
      >
        <option value="zh-CN" lang="zh-CN">
          {t("language.simplifiedChinese")}
        </option>
        <option value="en" lang="en">
          {t("language.english")}
        </option>
      </Select>
    </Card>
  );
}
