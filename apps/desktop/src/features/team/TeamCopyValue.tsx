import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
export function CopyValue({
  value,
  label,
  disabled = false,
}: {
  value: string;
  label: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation("team");
  const [status, setStatus] = useState<"idle" | "done" | "failed">("idle");
  return (
    <div className="shrink-0">
      <button
        type="button"
        disabled={disabled}
        className="inline-flex items-center justify-center gap-2 rounded-full bg-brand px-5 py-3 text-sm font-semibold text-white transition hover:opacity-85 disabled:opacity-40"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setStatus("done");
          } catch {
            setStatus("failed");
          }
        }}
      >
        {status === "done" ? <Check size={16} /> : <Copy size={16} />}
        {status === "done" ? t("sharing.copied") : label}
      </button>
      {status === "failed" && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {t("joinForm.copyFailed")}
        </p>
      )}
    </div>
  );
}
