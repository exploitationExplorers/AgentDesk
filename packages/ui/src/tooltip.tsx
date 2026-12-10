import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

/** Provider retained as a zero-overhead pass-through for drop-in compatibility. */
export function TooltipProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

interface TooltipCoords {
  top: number;
  left: number;
}

type TooltipSide = "top" | "right" | "bottom" | "left";

function computeTooltipCoords(rect: DOMRect, side: TooltipSide): TooltipCoords {
  const offset = 8;
  switch (side) {
    case "top":
      return { top: rect.top - offset, left: rect.left + rect.width / 2 };
    case "bottom":
      return { top: rect.bottom + offset, left: rect.left + rect.width / 2 };
    case "left":
      return { top: rect.top + rect.height / 2, left: rect.left - offset };
    case "right":
    default:
      return { top: rect.top + rect.height / 2, left: rect.right + offset };
  }
}

const TOOLTIP_TRANSFORM: Record<TooltipSide, string> = {
  top: "translate(-50%, -100%)",
  bottom: "translate(-50%, 0)",
  left: "translate(-100%, -50%)",
  right: "translate(0, -50%)",
};

/** Zero-dependency portal tooltip replacing @radix-ui/react-tooltip. */
export function Tooltip({
  content,
  children,
  side = "right",
}: {
  content: ReactNode;
  children: ReactNode;
  side?: TooltipSide;
}) {
  const [coords, setCoords] = useState<TooltipCoords | null>(null);
  const timerRef = useRef<number | null>(null);
  const tooltipId = useId();

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const show = useCallback(
    (target: HTMLElement) => {
      clearTimer();
      timerRef.current = window.setTimeout(() => {
        setCoords(computeTooltipCoords(target.getBoundingClientRect(), side));
      }, 280);
    },
    [clearTimer, side],
  );

  const hide = useCallback(() => {
    clearTimer();
    setCoords(null);
  }, [clearTimer]);

  if (!isValidElement(children)) return <>{children}</>;

  const child = children as ReactElement<Record<string, unknown>>;
  const trigger = cloneElement(child, {
    "aria-describedby": coords ? tooltipId : child.props["aria-describedby"],
    onMouseEnter: (event: MouseEvent<HTMLElement>) => {
      (child.props.onMouseEnter as ((e: MouseEvent<HTMLElement>) => void) | undefined)?.(event);
      show(event.currentTarget);
    },
    onMouseLeave: (event: MouseEvent<HTMLElement>) => {
      (child.props.onMouseLeave as ((e: MouseEvent<HTMLElement>) => void) | undefined)?.(event);
      hide();
    },
    onFocus: (event: FocusEvent<HTMLElement>) => {
      (child.props.onFocus as ((e: FocusEvent<HTMLElement>) => void) | undefined)?.(event);
      show(event.currentTarget);
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      (child.props.onBlur as ((e: FocusEvent<HTMLElement>) => void) | undefined)?.(event);
      hide();
    },
  });

  return (
    <>
      {trigger}
      {coords && typeof document !== "undefined"
        ? createPortal(
            <div
              id={tooltipId}
              role="tooltip"
              style={{
                position: "fixed",
                top: coords.top,
                left: coords.left,
                transform: TOOLTIP_TRANSFORM[side],
              }}
              className="lb-glass lb-glass-elevated pointer-events-none z-50 rounded-lg px-2 py-1 text-[12px] text-fg animate-fade-in"
            >
              {content}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
