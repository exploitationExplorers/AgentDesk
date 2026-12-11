import type { ReactNode } from "react";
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
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={title}
    >
      {children}
    </Dialog>
  );
}
