import { X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { cn } from "./cn";
import { AnimatePresence, drawerVariants, motion, panelVariants } from "./motion";

export { Tabs, TabsContent, TabsList, TabsTrigger, type TabsProps } from "./tabs";
export { Tooltip, TooltipProvider } from "./tooltip";

function useDialogLifecycle(
  open: boolean,
  onOpenChange: (open: boolean) => void,
  contentRef: RefObject<HTMLDivElement | null>,
  onOpenAutoFocus?: (event: Event) => void,
  onCloseAutoFocus?: (event: Event) => void,
) {
  const callbacks = useRef({ onOpenChange, onOpenAutoFocus, onCloseAutoFocus });

  // Changing handlers during a render must not restart the dialog's focus lifecycle.
  useLayoutEffect(() => {
    callbacks.current = { onOpenChange, onOpenAutoFocus, onCloseAutoFocus };
  }, [onOpenChange, onOpenAutoFocus, onCloseAutoFocus]);

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement;

    const focusEvent = new Event("openAutoFocus", { cancelable: true });
    callbacks.current.onOpenAutoFocus?.(focusEvent);
    if (!focusEvent.defaultPrevented) {
      contentRef.current?.focus();
    }

    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        callbacks.current.onOpenChange(false);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      const closeEvent = new Event("closeAutoFocus", { cancelable: true });
      callbacks.current.onCloseAutoFocus?.(closeEvent);
      if (!closeEvent.defaultPrevented && previousFocus instanceof HTMLElement) {
        previousFocus.focus();
      }
    };
  }, [open, contentRef]);
}

export function Dialog({
  open,
  onOpenChange,
  onOpenAutoFocus,
  onCloseAutoFocus,
  title,
  description,
  children,
  footer,
  className,
  closeLabel = "关闭",
  lang,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenAutoFocus?: (event: Event) => void;
  onCloseAutoFocus?: (event: Event) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  closeLabel?: string;
  lang?: string;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const contentRef = useRef<HTMLDivElement>(null);
  useDialogLifecycle(open, onOpenChange, contentRef, onOpenAutoFocus, onCloseAutoFocus);

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open ? (
        <>
          <motion.div
            className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[6px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onMouseDown={() => onOpenChange(false)}
          />
          <motion.div
            ref={contentRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
            lang={lang}
            variants={panelVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            className={cn(
              "lb-glass lb-glass-elevated fixed left-1/2 top-1/2 z-50 flex max-h-[86vh] w-[min(560px,92vw)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl focus:outline-none",
              className,
            )}
          >
            <div className="flex items-start justify-between gap-4 border-b px-5 py-4">
              <div>
                <h2 id={titleId} className="text-[15px] font-semibold">
                  {title}
                </h2>
                {description ? (
                  <p id={descriptionId} className="mt-1 text-[12.5px] text-muted">
                    {description}
                  </p>
                ) : (
                  <p id={descriptionId} className="sr-only">
                    {String(title)}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                className="rounded-lg p-1 text-muted transition-colors hover:bg-surface-2 hover:text-fg"
                aria-label={closeLabel}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
            {footer ? (
              <div className="flex justify-end gap-2 border-t px-5 py-3">{footer}</div>
            ) : null}
          </motion.div>
        </>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

export function Drawer({
  open,
  onOpenChange,
  title,
  children,
  width = 520,
  closeLabel = "关闭",
  lang,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  children: ReactNode;
  width?: number;
  closeLabel?: string;
  lang?: string;
}) {
  const titleId = useId();
  const contentRef = useRef<HTMLDivElement>(null);
  useDialogLifecycle(open, onOpenChange, contentRef);

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open ? (
        <>
          <motion.div
            className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[4px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onMouseDown={() => onOpenChange(false)}
          />
          <motion.div
            ref={contentRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            lang={lang}
            style={{ width }}
            variants={drawerVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            className="lb-glass lb-glass-elevated fixed right-0 top-0 z-50 flex h-full max-w-[94vw] flex-col border-l focus:outline-none"
          >
            <div className="flex items-center justify-between border-b px-5 py-3.5">
              <h2 id={titleId} className="text-[15px] font-semibold">
                {title}
              </h2>
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                className="rounded-lg p-1 text-muted transition-colors hover:bg-surface-2 hover:text-fg"
                aria-label={closeLabel}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
          </motion.div>
        </>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
