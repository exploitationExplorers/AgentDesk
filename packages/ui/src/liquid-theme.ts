export type LiquidAccent = "blue" | "purple" | "rose" | "amber" | "emerald" | "graphite";

export const LIQUID_ACCENTS: ReadonlyArray<{ id: LiquidAccent; swatch: string }> = [
  { id: "blue", swatch: "#007AFF" },
  { id: "purple", swatch: "#8B5CF6" },
  { id: "rose", swatch: "#FF2D55" },
  { id: "amber", swatch: "#F59E0B" },
  { id: "emerald", swatch: "#10B981" },
  { id: "graphite", swatch: "#64748B" },
];

export function isLiquidAccent(value: unknown): value is LiquidAccent {
  return typeof value === "string" && LIQUID_ACCENTS.some((item) => item.id === value);
}

export function applyLiquidAccent(accent: LiquidAccent): void {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-accent", accent);
}

interface ViewTransitionLike {
  finished: Promise<void>;
}

type DocumentWithTransition = Document & {
  startViewTransition?: (update: () => void) => ViewTransitionLike;
};

const PRISM_ID = "ad-liquid-theme-prism";
let waveActive = false;

function ensurePrismNode(): HTMLDivElement {
  const existing = document.getElementById(PRISM_ID);
  if (existing instanceof HTMLDivElement) return existing;
  const el = document.createElement("div");
  el.id = PRISM_ID;
  el.className = "ad-theme-prism-overlay";
  el.setAttribute("aria-hidden", "true");
  document.body.appendChild(el);
  return el;
}

export interface LiquidThemeWaveOptions {
  /** Click or pointer origin in viewport coordinates. */
  origin?: { x: number; y: number } | null;
  /** Synchronous DOM theme update executed inside the View Transition snapshot. */
  applyTheme: () => void;
}

/**
 * Triggers a radial feathered Liquid Glass chromatic refraction wave from the
 * click origin using the native View Transitions API, degrading gracefully
 * when reduced motion is preferred or View Transitions are unsupported.
 */
export function runLiquidThemeWave({ origin, applyTheme }: LiquidThemeWaveOptions): void {
  if (typeof document === "undefined" || typeof window === "undefined") {
    applyTheme();
    return;
  }

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const doc = document as DocumentWithTransition;
  if (waveActive || reduced || typeof doc.startViewTransition !== "function") {
    applyTheme();
    return;
  }

  const x = origin?.x ?? window.innerWidth - 40;
  const y = origin?.y ?? 32;
  const maxR =
    Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)) + 180;
  // Ring peak sits at ~75% of the 220px radius (165px); offset from viewport center to click origin.
  const dx = x - window.innerWidth / 2;
  const dy = y - window.innerHeight / 2;
  const prismScale = (maxR / 165).toFixed(2);

  const root = document.documentElement;
  root.style.setProperty("--ad-vt-x", `${x}px`);
  root.style.setProperty("--ad-vt-y", `${y}px`);
  root.style.setProperty("--ad-vt-dx", `${dx}px`);
  root.style.setProperty("--ad-vt-dy", `${dy}px`);
  root.style.setProperty("--ad-vt-max-r", `${maxR}px`);
  root.style.setProperty("--ad-vt-scale", prismScale);

  const prism = ensurePrismNode();
  waveActive = true;

  try {
    const transition = doc.startViewTransition(() => {
      applyTheme();
      prism.classList.add("active");
    });
    void transition.finished.finally(() => {
      prism.classList.remove("active");
      waveActive = false;
    });
  } catch {
    prism.classList.remove("active");
    waveActive = false;
    applyTheme();
  }
}
