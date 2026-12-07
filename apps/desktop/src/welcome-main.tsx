import "tailwindcss/preflight.css";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { desktopI18n } from "./i18n/i18n";
import { WelcomePage } from "./features/welcome/WelcomePage";

createRoot(document.getElementById("root")!).render(
  <I18nextProvider i18n={desktopI18n}>
    <WelcomePage />
  </I18nextProvider>,
);
