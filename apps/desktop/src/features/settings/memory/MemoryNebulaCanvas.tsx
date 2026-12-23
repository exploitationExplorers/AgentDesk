import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  MemoryGraphNode,
  MemoryHyperedge,
  MemoryPyramidLevel,
  MemoryPyramidNode,
} from "@agentdesk/shared";
import { collectNeighborIds, layoutStarLabels, projectNodes3D } from "./memory-os-schemas";
import { MemoryCanvasControls, MemoryCanvasHud } from "./MemoryCanvasControls";
import { MemoryMipmapView } from "./MemoryMipmapView";
import { separateProjectedStars } from "./star-hit-layout";
import { drawNebulaFrame } from "./nebula-renderer";

interface Props {
  level: MemoryPyramidLevel;
  nodes: readonly MemoryGraphNode[];
  hyperedges: readonly MemoryHyperedge[];
  pyramid: readonly MemoryPyramidNode[];
  highlightedIds: ReadonlySet<string>;
  reviewNodeIds: ReadonlySet<string>;
  analysisNodeIds: ReadonlySet<string>;
  selectedId?: string;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  onSelect: (id: string) => void;
}

const DEFAULT_ORBIT = { rotY: 0.22, rotX: 0.14, zoom: 1 };

export function MemoryNebulaCanvas({
  level,
  nodes,
  hyperedges,
  pyramid,
  highlightedIds,
  reviewNodeIds,
  analysisNodeIds,
  selectedId,
  fullscreen,
  onToggleFullscreen,
  onSelect,
}: Props) {
  const { t } = useTranslation("settings");
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });
  const nodeAlphaRef = useRef<Map<string, number>>(new Map());
  const timeRef = useRef(0);

  const [size, setSize] = useState({ width: 720, height: 360 });
  const [orbit, setOrbit] = useState(DEFAULT_ORBIT);
  const [autoOrbit, setAutoOrbit] = useState(false);
  const [hoveredId, setHoveredId] = useState<string>();
  const [reducedMotion, setReducedMotion] = useState(
    () => typeof window !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [docVisible, setDocVisible] = useState(
    () => typeof document === "undefined" || !document.hidden,
  );
  const [inView, setInView] = useState(true);

  const pyramidForLevel = useMemo(
    () => pyramid.filter((item) => item.level === level),
    [pyramid, level],
  );
  const isMipmapView = level !== "episode" && pyramidForLevel.length > 0;

  const visibleNodes = useMemo(
    () =>
      [...nodes]
        .sort(
          (left, right) =>
            Number(highlightedIds.has(right.id)) - Number(highlightedIds.has(left.id)),
        )
        .slice(0, 48),
    [nodes, highlightedIds],
  );

  const visibleNodeIds = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);

  useEffect(() => {
    setHoveredId(undefined);
  }, [selectedId, fullscreen]);

  useEffect(() => {
    if (!autoOrbit || reducedMotion || !docVisible || !inView || isMipmapView) return;
    const timer = window.setInterval(() => {
      if (dragRef.current.active) return;
      setOrbit((prev) => ({ ...prev, rotY: prev.rotY + 0.012 }));
    }, 45);
    return () => window.clearInterval(timer);
  }, [autoOrbit, reducedMotion, docVisible, inView, isMipmapView]);

  // Track prefers-reduced-motion, tab visibility, and viewport intersection to pause animation cleanly
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onMedia = () => setReducedMotion(media.matches);
    const onVisibility = () => setDocVisible(!document.hidden);
    media.addEventListener("change", onMedia);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      media.removeEventListener("change", onMedia);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || isMipmapView) return;
    const syncSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    syncSize();
    const resizeObs = new ResizeObserver(syncSize);
    resizeObs.observe(el);
    const viewObs =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver((entries) => setInView(entries.some((e) => e.isIntersecting)));
    viewObs?.observe(el);
    return () => {
      resizeObs.disconnect();
      viewObs?.disconnect();
    };
  }, [fullscreen, isMipmapView]);

  const activeHoveredId = hoveredId && visibleNodeIds.has(hoveredId) ? hoveredId : undefined;
  const activeSelectedId = selectedId && visibleNodeIds.has(selectedId) ? selectedId : undefined;
  const focusId = activeHoveredId ?? activeSelectedId;
  const neighborIds = useMemo(() => collectNeighborIds(focusId, hyperedges), [focusId, hyperedges]);

  const projected = useMemo(() => {
    const stars = projectNodes3D(
      visibleNodes,
      size.width,
      size.height,
      orbit.rotY,
      orbit.rotX,
      orbit.zoom,
    );
    return separateProjectedStars(stars.sort((left, right) => right.depth - left.depth));
  }, [visibleNodes, size.width, size.height, orbit.rotY, orbit.rotX, orbit.zoom]);

  const labelLayouts = useMemo(() => {
    const elevated =
      neighborIds.size > 0 ? new Set([...highlightedIds, ...neighborIds]) : highlightedIds;
    return layoutStarLabels(projected, {
      width: size.width,
      height: size.height,
      zoom: orbit.zoom,
      selectedId: focusId,
      highlightedIds: elevated,
      reviewNodeIds,
    });
  }, [
    projected,
    size.width,
    size.height,
    orbit.zoom,
    focusId,
    highlightedIds,
    neighborIds,
    reviewNodeIds,
  ]);

  useEffect(() => {
    const map = nodeAlphaRef.current;
    const present = new Set(visibleNodes.map((n) => n.id));
    for (const id of map.keys()) if (!present.has(id)) map.delete(id);
    for (const node of visibleNodes)
      if (!map.has(node.id)) map.set(node.id, reducedMotion ? 1 : 0.15);
  }, [visibleNodes, reducedMotion]);

  // Real-time Canvas 2D observatory loop (pauses when reduced-motion, hidden, or offscreen)
  useEffect(() => {
    if (isMipmapView) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.max(1, Math.floor(size.width * dpr));
    const targetH = Math.max(1, Math.floor(size.height * dpr));
    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const renderOnce = (dtSec: number) => {
      if (!reducedMotion) {
        timeRef.current += dtSec;
        for (const [id, alpha] of nodeAlphaRef.current) {
          if (alpha < 1) nodeAlphaRef.current.set(id, Math.min(1, alpha + dtSec * 3.6));
        }
      } else {
        for (const id of nodeAlphaRef.current.keys()) nodeAlphaRef.current.set(id, 1);
      }
      drawNebulaFrame({
        ctx,
        width: size.width,
        height: size.height,
        rotY: orbit.rotY,
        rotX: orbit.rotX,
        zoom: orbit.zoom,
        timeSec: timeRef.current,
        reducedMotion,
        projected,
        hyperedges,
        highlightedIds,
        reviewNodeIds,
        analysisNodeIds,
        neighborIds,
        focusId,
        selectedId: activeSelectedId,
        hoveredId: activeHoveredId,
        nodeAlpha: nodeAlphaRef.current,
      });
    };

    renderOnce(0);
    if (reducedMotion || !docVisible || !inView) return;

    let raf = 0;
    let prev = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.06, Math.max(0, (now - prev) / 1000));
      prev = now;
      renderOnce(dt);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [
    isMipmapView,
    size.width,
    size.height,
    orbit.rotY,
    orbit.rotX,
    orbit.zoom,
    projected,
    hyperedges,
    highlightedIds,
    reviewNodeIds,
    analysisNodeIds,
    neighborIds,
    focusId,
    activeSelectedId,
    activeHoveredId,
    reducedMotion,
    docVisible,
    inView,
  ]);

  const { visibleNeighborCount, visibleEdgeCount } = useMemo(() => {
    let neighbors = 0;
    for (const id of neighborIds) if (visibleNodeIds.has(id)) neighbors += 1;
    const edges = hyperedges.filter(
      (edge) => edge.memberNodeIds.filter((id) => visibleNodeIds.has(id)).length >= 2,
    ).length;
    return { visibleNeighborCount: neighbors, visibleEdgeCount: edges };
  }, [visibleNodeIds, neighborIds, hyperedges]);

  if (isMipmapView) {
    return <MemoryMipmapView items={pyramidForLevel} fullscreen={fullscreen} />;
  }

  const stopDrag = () => {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    setHoveredId(undefined);
  };
  const clearHover = (id: string) => setHoveredId((prev) => (prev === id ? undefined : prev));

  return (
    <div
      ref={containerRef}
      data-testid="memory-nebula-canvas"
      onPointerDown={(event) => {
        if ((event.target as HTMLElement).closest("button")) return;
        dragRef.current = { active: true, x: event.clientX, y: event.clientY };
        setHoveredId(undefined);
      }}
      onPointerMove={(event) => {
        if (!dragRef.current.active) return;
        const dx = event.clientX - dragRef.current.x;
        const dy = event.clientY - dragRef.current.y;
        dragRef.current = { active: true, x: event.clientX, y: event.clientY };
        setOrbit((prev) => ({
          ...prev,
          rotY: prev.rotY + dx * 0.006,
          rotX: Math.max(-1.05, Math.min(1.05, prev.rotX + dy * 0.005)),
        }));
      }}
      onPointerUp={stopDrag}
      onPointerCancel={stopDrag}
      onPointerLeave={() => {
        dragRef.current.active = false;
        setHoveredId(undefined);
      }}
      onWheel={(event) => {
        event.preventDefault();
        const factor = event.deltaY > 0 ? 0.92 : 1.08;
        setOrbit((prev) => ({
          ...prev,
          zoom: Math.max(0.65, Math.min(1.9, Number((prev.zoom * factor).toFixed(3)))),
        }));
      }}
      className={`relative overflow-hidden rounded-2xl border border-white/12 bg-[#04060c] select-none ${
        fullscreen
          ? selectedId
            ? "h-[52vh] min-h-[320px] lg:h-full lg:min-h-0"
            : "h-full min-h-[320px] lg:min-h-0"
          : "h-[360px] sm:h-[420px]"
      }`}
    >
      <canvas
        ref={canvasRef}
        className="absolute inset-0 block h-full w-full cursor-grab active:cursor-grabbing"
      />

      <MemoryCanvasControls
        fullscreen={fullscreen}
        autoOrbit={autoOrbit}
        reducedMotion={reducedMotion}
        onZoomIn={() =>
          setOrbit((prev) => ({
            ...prev,
            zoom: Math.min(1.9, Number((prev.zoom * 1.12).toFixed(3))),
          }))
        }
        onZoomOut={() =>
          setOrbit((prev) => ({
            ...prev,
            zoom: Math.max(0.65, Number((prev.zoom * 0.89).toFixed(3))),
          }))
        }
        onRotateLeft={() => setOrbit((prev) => ({ ...prev, rotY: prev.rotY - 0.35 }))}
        onRotateRight={() => setOrbit((prev) => ({ ...prev, rotY: prev.rotY + 0.35 }))}
        onToggleAutoOrbit={() => setAutoOrbit((prev) => !prev)}
        onReset={() => {
          setAutoOrbit(false);
          setOrbit(DEFAULT_ORBIT);
        }}
        onToggleFullscreen={onToggleFullscreen}
      />

      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
        {projected.map(({ node, sx, sy, orbRadius }) => {
          const isSel = node.id === activeSelectedId;
          const isHov = node.id === activeHoveredId;
          const isNeighbor = neighborIds.has(node.id);
          const isLit = highlightedIds.has(node.id);
          const isReview = reviewNodeIds.has(node.id);
          const layout = labelLayouts.get(node.id) ?? {
            dx: 0,
            dy: Math.ceil(orbRadius) + 14,
            visible: true,
          };
          const showPill = layout.visible || isHov || isSel || isNeighbor || isLit;
          const dimmed = Boolean(focusId) && !isSel && !isHov && !isNeighbor && !isLit;
          return (
            <button
              key={node.id}
              type="button"
              onClick={() => onSelect(node.id)}
              onPointerEnter={() => {
                if (!dragRef.current.active) setHoveredId(node.id);
              }}
              onPointerLeave={() => clearHover(node.id)}
              onFocus={() => setHoveredId(node.id)}
              onBlur={() => clearHover(node.id)}
              style={{
                left: `${sx}px`,
                top: `${sy}px`,
                transform: "translate(-50%, -50%)",
                zIndex: isSel || isHov ? 30 : isNeighbor || isLit ? 22 : 10,
              }}
              className="pointer-events-auto absolute h-6 w-6 rounded-full focus:outline-none"
            >
              <span
                style={{
                  transform: `translate(calc(-50% + ${layout.dx}px), calc(-50% + ${layout.dy}px))`,
                }}
                className={
                  showPill
                    ? `pointer-events-auto absolute top-1/2 left-1/2 max-w-[132px] truncate rounded-md border px-1.5 py-0.5 text-[10.5px] leading-tight whitespace-nowrap backdrop-blur-md transition-[opacity,border-color,background-color,color] duration-200 motion-reduce:transition-none ${
                        dimmed ? "opacity-35" : "opacity-100"
                      } ${
                        isSel || isHov
                          ? "border-white/55 bg-[#111931]/95 font-semibold text-white"
                          : isNeighbor
                            ? "border-amber-300/55 bg-[#1b160c]/90 font-medium text-amber-100"
                            : isLit
                              ? "border-cyan-300/60 bg-[#0d1528]/92 font-semibold text-cyan-100"
                              : isReview
                                ? "border-amber-400/50 bg-[#1a1308]/88 text-amber-100"
                                : "border-white/12 bg-[#080b14]/78 text-slate-200 hover:border-white/30"
                      }`
                    : "sr-only"
                }
              >
                {node.title}
              </span>
            </button>
          );
        })}
      </div>

      <MemoryCanvasHud
        nodeCount={visibleNodes.length}
        edgeCount={visibleEdgeCount}
        neighborCount={visibleNeighborCount}
        showNeighbors={Boolean(focusId)}
        rotY={orbit.rotY}
        zoom={orbit.zoom}
      />

      {visibleNodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center px-6 text-center text-xs text-slate-400">
          {t("memoryOs.emptyNebula")}
        </div>
      )}
    </div>
  );
}
