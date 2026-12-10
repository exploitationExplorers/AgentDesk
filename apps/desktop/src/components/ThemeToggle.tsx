import { LiquidAccentPicker, LiquidThemeToggle, type LiquidAccent } from "@agentdesk/ui";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { applyAccent, applyTheme, isDarkTheme, useUi } from "../stores/ui";

export function ThemeToggle() {
  const { t } = useTranslation("workbench");
  const theme = useUi((state) => state.theme);
  const accent = useUi((state) => state.accent);
  const [systemDark, setSystemDark] = useState(() => isDarkTheme("system"));

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => setSystemDark(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  const isDark = theme === "system" ? systemDark : theme === "dark";

  const handleToggleTheme = useCallback((nextDark: boolean) => {
    const next = nextDark ? "dark" : "light";
    useUi.getState().setTheme(next);
    applyTheme(next);
  }, []);

  const handleChangeAccent = useCallback((nextAccent: LiquidAccent) => {
    useUi.getState().setAccent(nextAccent);
    applyAccent(nextAccent);
  }, []);

  return (
    <div className="pointer-events-auto flex items-center gap-2">
      <LiquidAccentPicker
        value={accent}
        onChange={handleChangeAccent}
        label={t("theme.accent")}
        swatchLabels={{
          blue: t("theme.accents.blue"),
          purple: t("theme.accents.purple"),
          rose: t("theme.accents.rose"),
          amber: t("theme.accents.amber"),
          emerald: t("theme.accents.emerald"),
          graphite: t("theme.accents.graphite"),
        }}
      />
      <LiquidThemeToggle isDark={isDark} onToggle={handleToggleTheme} label={t("theme.toggle")} />
    </div>
  );
}
