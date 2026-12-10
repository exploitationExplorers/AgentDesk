import { Moon, Sun } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { cn } from "./cn";
import { LIQUID_ACCENTS, runLiquidThemeWave, type LiquidAccent } from "./liquid-theme";

export interface LiquidThemeToggleProps {
  /** Whether dark mode is currently active. */
  isDark: boolean;
  /** Called synchronously inside the View Transition to apply the next theme. */
  onToggle: (nextDark: boolean) => void;
  /** Accessible button label. */
  label: string;
  className?: string;
}

/**
 * Standalone Apple Liquid Glass theme toggle button with spring-morphed
 * sun/moon icon and radial chromatic refraction wave transition.
 */
export function LiquidThemeToggle({ isDark, onToggle, label, className }: LiquidThemeToggleProps) {
  function handleClick(event: MouseEvent<HTMLButtonElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX || rect.left + rect.width / 2;
    const y = event.clientY || rect.top + rect.height / 2;
    runLiquidThemeWave({
      origin: { x, y },
      applyTheme: () => onToggle(!isDark),
    });
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label={label}
      aria-pressed={isDark}
      title={label}
      className={cn("ad-liquid-theme-btn", className)}
    >
      <Sun className="ad-liquid-theme-sun h-4 w-4" aria-hidden="true" strokeWidth={2} />
      <Moon className="ad-liquid-theme-moon h-4 w-4" aria-hidden="true" strokeWidth={2} />
    </button>
  );
}

export interface LiquidAccentPickerProps {
  value: LiquidAccent;
  onChange: (accent: LiquidAccent) => void;
  label: string;
  showLabel?: boolean;
  swatchLabels?: Partial<Record<LiquidAccent, string>>;
  className?: string;
}

/** Zero-dependency frosted popover for selecting the Liquid Glass system accent tint. */
export function LiquidAccentPicker({
  value,
  onChange,
  label,
  showLabel = true,
  swatchLabels,
  className,
}: LiquidAccentPickerProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={cn("relative inline-flex", className)}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="listbox"
        title={label}
        onClick={() => setOpen((prev) => !prev)}
        className={cn("ad-liquid-accent-trigger", showLabel && "is-labeled")}
      >
        <span className="ad-liquid-accent-dot" aria-hidden="true" />
        {showLabel ? <span className="text-[12px] font-medium text-muted">{label}</span> : null}
      </button>
      {open ? (
        <div role="listbox" aria-label={label} className="ad-liquid-accent-popover">
          {LIQUID_ACCENTS.map((item) => {
            const active = item.id === value;
            const swatchLabel = swatchLabels?.[item.id] ?? item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={active}
                aria-label={swatchLabel}
                title={swatchLabel}
                style={{ backgroundColor: item.swatch }}
                className={cn("ad-liquid-swatch", active && "is-active")}
                onClick={() => {
                  onChange(item.id);
                  setOpen(false);
                }}
              />
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
