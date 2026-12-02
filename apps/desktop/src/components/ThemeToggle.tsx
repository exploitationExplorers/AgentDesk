import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { applyTheme, isDarkTheme, useUi } from "../stores/ui";
import { PixelToggle } from "./leibox/pixel-toggle/PixelToggle";

// The pixel toggle uses its selected state for the light theme.
export function ThemeToggle() {
  const { t } = useTranslation("workbench");
  const theme = useUi((state) => state.theme);
  const [systemDark, setSystemDark] = useState(() => isDarkTheme("system"));

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => setSystemDark(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  const changeTheme = useCallback((checked: boolean) => {
    const next = checked ? "light" : "dark";
    useUi.getState().setTheme(next);
    applyTheme(next);
  }, []);

  return (
    <PixelToggle
      className="w-[88px] shrink-0 lg:w-[100px]"
      options={{
        checked: theme === "system" ? !systemDark : theme === "light",
        compact: true,
        label: t("theme.light"),
        sound: false,
        onCheckedChange: changeTheme,
      }}
    />
  );
}
