import type { TeamMessage } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";

type Receipt = NonNullable<TeamMessage["importReceipt"]>;

export function ImportReceipt({ receipt }: { receipt: Receipt }) {
  const { t } = useTranslation("team");
  return (
    <div className="space-y-1">
      <strong>{t(`imports.stage.${receipt.stage}`)}</strong>
      <p>{t("imports.receipt", { ...receipt, id: receipt.id.slice(0, 8) })}</p>
    </div>
  );
}
