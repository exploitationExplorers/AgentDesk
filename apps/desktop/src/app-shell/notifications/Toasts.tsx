import { CheckCircle2, Info, TriangleAlert, X, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSyncExternalStore } from "react";
import { AnimatePresence, cn, motion, popVariants } from "@agentdesk/ui";
import { dismissToast, getToasts, subscribeToasts, type ToastTone } from "../../lib/toast";

const TONE: Record<ToastTone, { icon: typeof CheckCircle2; border: string; iconClass: string }> = {
  success: {
    icon: CheckCircle2,
    border: "border-success/40",
    iconClass: "text-success",
  },
  danger: {
    icon: XCircle,
    border: "border-danger/40",
    iconClass: "text-danger",
  },
  warning: {
    icon: TriangleAlert,
    border: "border-warning/40",
    iconClass: "text-warning",
  },
  info: {
    icon: Info,
    border: "border-border",
    iconClass: "text-muted",
  },
};

export function Toasts() {
  const { t } = useTranslation("workbench");
  const items = useSyncExternalStore(subscribeToasts, getToasts, getToasts);
  return (
    <div className="pointer-events-none fixed top-5 right-5 z-50 flex w-[min(360px,calc(100vw-2.5rem))] flex-col gap-2">
      <AnimatePresence initial={false}>
        {items.map((toast) => {
          const tone = TONE[toast.tone];
          const Icon = tone.icon;
          return (
            <motion.div
              key={toast.id}
              layout
              variants={popVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              className={cn(
                "pointer-events-auto flex items-start gap-3 rounded-2xl border bg-elevated p-3.5 shadow-2xl",
                tone.border,
              )}
            >
              <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", tone.iconClass)} />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold">{toast.title}</p>
                {toast.description ? (
                  <p className="mt-0.5 truncate text-[12px] text-muted">{toast.description}</p>
                ) : null}
              </div>
              <button
                type="button"
                className="rounded-lg p-0.5 text-subtle hover:bg-surface-2 hover:text-fg"
                onClick={() => dismissToast(toast.id)}
                aria-label={t("notifications.dismiss")}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
