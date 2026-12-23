import { useTranslation } from "react-i18next";
import { Maximize2, Minimize2, Orbit, RotateCcw, RotateCw, ZoomIn, ZoomOut } from "lucide-react";

interface MemoryCanvasControlsProps {
  fullscreen: boolean;
  autoOrbit: boolean;
  reducedMotion: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onRotateLeft: () => void;
  onRotateRight: () => void;
  onToggleAutoOrbit: () => void;
  onReset: () => void;
  onToggleFullscreen: () => void;
}

const BTN_CLASS =
  "inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#090d1a]/82 px-2 py-1 text-[11px] text-slate-200 backdrop-blur-md transition-colors hover:bg-white/10 disabled:opacity-40";

export function MemoryCanvasControls({
  fullscreen,
  autoOrbit,
  reducedMotion,
  onZoomIn,
  onZoomOut,
  onRotateLeft,
  onRotateRight,
  onToggleAutoOrbit,
  onReset,
  onToggleFullscreen,
}: MemoryCanvasControlsProps) {
  const { t } = useTranslation("settings");
  return (
    <div
      role="toolbar"
      aria-label={t("memoryOs.nav.toolbarLabel")}
      className="absolute top-3 right-3 z-20 flex flex-wrap items-center justify-end gap-1"
    >
      <button
        type="button"
        aria-label={t("memoryOs.nav.zoomOut")}
        onClick={onZoomOut}
        className={BTN_CLASS}
      >
        <ZoomOut size={12} />
      </button>
      <button
        type="button"
        aria-label={t("memoryOs.nav.zoomIn")}
        onClick={onZoomIn}
        className={BTN_CLASS}
      >
        <ZoomIn size={12} />
      </button>
      <button
        type="button"
        aria-label={t("memoryOs.nav.rotateLeft")}
        onClick={onRotateLeft}
        className={BTN_CLASS}
      >
        <RotateCcw size={12} />
      </button>
      <button
        type="button"
        aria-label={t("memoryOs.nav.rotateRight")}
        onClick={onRotateRight}
        className={BTN_CLASS}
      >
        <RotateCw size={12} />
      </button>
      <button
        type="button"
        data-testid="memory-auto-orbit"
        aria-pressed={autoOrbit && !reducedMotion}
        disabled={reducedMotion}
        onClick={onToggleAutoOrbit}
        className={`${BTN_CLASS} ${
          autoOrbit && !reducedMotion ? "border-cyan-300/50 bg-cyan-500/20 text-cyan-100" : ""
        }`}
      >
        <Orbit size={12} />
        <span className="hidden md:inline">{t("memoryOs.nav.autoOrbit")}</span>
      </button>
      <button
        type="button"
        aria-label={t("memoryOs.resetView")}
        onClick={onReset}
        className={BTN_CLASS}
      >
        <RotateCcw size={12} />
        <span className="hidden sm:inline">{t("memoryOs.resetView")}</span>
      </button>
      <button type="button" onClick={onToggleFullscreen} className={BTN_CLASS}>
        {fullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
        <span>{t(fullscreen ? "memoryOs.fullscreenExit" : "memoryOs.fullscreenEnter")}</span>
      </button>
    </div>
  );
}

export function MemoryCanvasHud({
  nodeCount,
  edgeCount,
  neighborCount,
  showNeighbors,
  rotY,
  zoom,
}: {
  nodeCount: number;
  edgeCount: number;
  neighborCount: number;
  showNeighbors: boolean;
  rotY: number;
  zoom: number;
}) {
  const { t } = useTranslation("settings");
  return (
    <div className="pointer-events-none absolute right-3 bottom-2.5 left-3 z-10 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-400">
      <div className="rounded-lg border border-white/10 bg-[#070a14]/78 px-2.5 py-1 backdrop-blur-md">
        <span className="font-mono text-slate-200">
          {t("memoryOs.canvasStats", { nodes: nodeCount, edges: edgeCount })}
        </span>
        {showNeighbors && neighborCount > 0 && (
          <span className="ml-2 text-amber-200">
            · {t("memoryOs.neighborLinked", { count: neighborCount })}
          </span>
        )}
        <span className="ml-2 hidden text-slate-400 md:inline">· {t("memoryOs.canvasHint")}</span>
      </div>
      <div className="hidden rounded-lg border border-white/10 bg-[#070a14]/75 px-2.5 py-1 font-mono text-slate-400 backdrop-blur-md lg:block">
        {Math.round(((rotY * 180) / Math.PI) % 360)}° / {Math.round(zoom * 100)}% ·{" "}
        {t("memoryOs.canvasLegend")}
      </div>
    </div>
  );
}
