import { forwardRef, type HTMLAttributes, type PointerEvent } from "react";
import { cn } from "./cn";
import { GlassSurface } from "./leibox/glass-surface";

export interface LiquidCardProps extends HTMLAttributes<HTMLDivElement> {
  /** Enables tactile hover lift and pointer-following specular spotlight sheen. */
  interactive?: boolean;
  elevated?: boolean;
}

/**
 * Apple Liquid Glass card with zero-rerender pointer-following specular sheen.
 * Updates CSS custom properties directly on the DOM node for 60fps+ compositing.
 */
export const LiquidCard = forwardRef<HTMLDivElement, LiquidCardProps>(
  ({ className, interactive = false, elevated = false, onPointerMove, ...props }, ref) => {
    function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
      const rect = event.currentTarget.getBoundingClientRect();
      event.currentTarget.style.setProperty("--ad-mx", `${event.clientX - rect.left}px`);
      event.currentTarget.style.setProperty("--ad-my", `${event.clientY - rect.top}px`);
      onPointerMove?.(event);
    }

    return (
      <GlassSurface
        ref={ref}
        elevated={elevated}
        onPointerMove={handlePointerMove}
        className={cn(
          "ad-card ad-liquid-card rounded-[18px]",
          interactive && "ad-liquid-card-interactive",
          className,
        )}
        {...props}
      />
    );
  },
);
LiquidCard.displayName = "LiquidCard";

/**
 * Subtle living ambient gradient backdrop behind frosted Liquid Glass shells.
 * Automatically pauses animations when prefers-reduced-motion is enabled.
 */
export function LiquidBackdrop({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn("ad-liquid-backdrop", className)}>
      <div className="ad-liquid-orb ad-liquid-orb-1" />
      <div className="ad-liquid-orb ad-liquid-orb-2" />
      <div className="ad-liquid-orb ad-liquid-orb-3" />
    </div>
  );
}
