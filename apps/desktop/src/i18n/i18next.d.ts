import "i18next";
import type { desktopResources } from "./i18n";

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "settings";
    resources: (typeof desktopResources)["en"];
    strictKeyChecks: true;
  }
}
