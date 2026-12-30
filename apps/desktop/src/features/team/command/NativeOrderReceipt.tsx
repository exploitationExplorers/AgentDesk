import { useMutation } from "@tanstack/react-query";
import { TeamOrderReceiptCheck } from "@agentdesk/shared";
import { ShieldCheck, History } from "lucide-react";
import { useTranslation } from "react-i18next";
import { teamRequest } from "../team-api";
import { CopyValue } from "../TeamCopyValue";

type Props = { id: string; receiptId: string; token: string; owner: boolean };

export function NativeOrderReceipt({ id, receiptId, token, owner }: Props) {
  const { t } = useTranslation("team");
  const check = useMutation({
    mutationFn: async () =>
      TeamOrderReceiptCheck.parse(
        await teamRequest<unknown>(`/operations/${id}/order-receipt`, token),
      ),
    retry: false,
    gcTime: 0,
  });
  return (
    <div className="rank-receipt" role="status">
      <h4>
        <ShieldCheck size={16} aria-hidden />
        {t("brand.verified")}
      </h4>
      <p>
        <History size={13} aria-hidden />
        {t("brand.historical")}
      </p>
      <div className="rank-receipt-id">
        <code>{receiptId}</code>
        <CopyValue label={t("brand.copy")} value={receiptId} />
      </div>
      {owner && (
        <button disabled={check.isPending} onClick={() => check.mutate()}>
          {t("brand.recheck")}
        </button>
      )}
      {owner && check.data?.receiptId === receiptId && (
        <p>{t("brand.checked", { value: check.data.observedValue })}</p>
      )}
      {owner && (check.isError || (check.data && check.data.receiptId !== receiptId)) && (
        <p role="alert">{t("brand.checkError")}</p>
      )}
    </div>
  );
}
