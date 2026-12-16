import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Dialog } from "@agentdesk/ui";

export function TeamModal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation("team");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      closeLabel={t("page.close")}
      title={title}
    >
      {children}
    </Dialog>
  );
}
