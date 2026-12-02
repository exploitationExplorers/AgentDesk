import { useTranslation } from "react-i18next";

export function VersionInstructions({ text }: { text: string }) {
  const { t } = useTranslation("settings");
  return (
    <p className="whitespace-pre-wrap break-words text-xs leading-7 text-muted">
      {text || t("evolution.instructionsDefault")}
    </p>
  );
}
