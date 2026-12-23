import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Orbit, RotateCcw, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import type { TeamMemoryGraphEdge, TeamMemoryGraphNode } from "@agentdesk/shared";
import {
  collectTeamNeighborIds,
  drawTeamMemoryNebulaFrame,
  projectTeamGraphNodes3D,
} from "./team-memory-graph-projection";

interface TeamMemoryGraphCanvasProps {
  nodes: readonly TeamMemoryGraphNode[];
  edges: readonly TeamMemoryGraphEdge[];
  selectedId?: string;
  onSelect: (id: string) => void;
}

const DEFAULT_ORBIT = { rotY: 0.24, rotX: 0.14, zoom: 1 };
const CTL_BTN =
  "inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#090d1a]/82 px-2 py-1 text-[11px] text-slate-200 backdrop-blur-md hover:bg-white/10 disabled:opacity-40";

export function TeamMemoryGraphCanvas({
  nodes,
  edges,
  selectedId,
  onSelect,
}: TeamMemoryGraphCanvasProps) {
  const { t } = useTranslation("team");
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });
  const timeRef = useRef(0);

  const [hoveredId, setHoveredId] = useState<string>();
  const [orbit, setOrbit] = useState(DEFAULT_ORBIT);
  const [autoOrbit, setAutoOrbit] = useState(false);
  const [size, setSize] = useState({ width: 700, height: 360 });
  const [reducedMotion, setReducedMotion] = useState(
    () => typeof window !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [docVisible, setDocVisible] = useState(
    () => typeof document === "undefined" || !document.hidden,
  );
  const [inView, setInView] = useState(true);

  const nodeIds = useMemo(() => new Set(nodes.map((node) => node.id)), [nodes]);
  const activeHoveredId = hoveredId && nodeIds.has(hoveredId) ? hoveredId : undefined;
  const activeSelectedId = selectedId && nodeIds.has(selectedId) ? selectedId : undefined;
  const focusId = activeHoveredId ?? activeSelectedId;
  const neighborIds = useMemo(() => collectTeamNeighborIds(focusId, edges), [focusId, edges]);

  useEffect(() => {
    setHoveredId(undefined);
  }, [activeSelectedId]);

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
    if (!el) return;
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
  }, []);

  useEffect(() => {
    if (!autoOrbit || reducedMotion || !docVisible || !inView) return;
    const timer = window.setInterval(() => {
      if (dragRef.current.active) return;
      setOrbit((prev) => ({ ...prev, rotY: prev.rotY + 0.012 }));
    }, 45);
    return () => window.clearInterval(timer);
  }, [autoOrbit, reducedMotion, docVisible, inView]);

  const projected = useMemo(
    () =>
      projectTeamGraphNodes3D(nodes, size.width, size.height, orbit.rotY, orbit.rotX, orbit.zoom),
    [nodes, size.width, size.height, orbit.rotY, orbit.rotX, orbit.zoom],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const tw = Math.max(1, Math.floor(size.width * dpr));
    const th = Math.max(1, Math.floor(size.height * dpr));
    if (canvas.width !== tw) canvas.width = tw;
    if (canvas.height !== th) canvas.height = th;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const draw = (dt: number) => {
      if (!reducedMotion) timeRef.current += dt;
      drawTeamMemoryNebulaFrame({
        ctx,
        width: size.width,
        height: size.height,
        rotY: orbit.rotY,
        rotX: orbit.rotX,
        zoom: orbit.zoom,
        timeSec: timeRef.current,
        reducedMotion,
        projected,
        edges,
        neighborIds,
        focusId,
        selectedId: activeSelectedId,
        hoveredId: activeHoveredId,
      });
    };
    draw(0);
    if (reducedMotion || !docVisible || !inView) return;
    let raf = 0;
    let prev = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.06, Math.max(0, (now - prev) / 1000));
      prev = now;
      draw(dt);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [
    size.width,
    size.height,
    orbit.rotY,
    orbit.rotX,
    orbit.zoom,
    projected,
    edges,
    neighborIds,
    focusId,
    activeSelectedId,
    activeHoveredId,
    reducedMotion,
    docVisible,
    inView,
  ]);

  const stopDrag = () => {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    setHoveredId(undefined);
  };

  return (
    <div
      ref={containerRef}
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
          zoom: Math.max(0.65, Math.min(1.85, Number((prev.zoom * factor).toFixed(3)))),
        }));
      }}
      className="relative h-[340px] overflow-hidden rounded-2xl border border-white/12 bg-[#04060c] select-none sm:h-[390px]"
    >
      <canvas
        ref={canvasRef}
        className="absolute inset-0 block h-full w-full cursor-grab active:cursor-grabbing"
      />

      <div
        role="toolbar"
        aria-label={t("memoryGraph.navLabel")}
        className="absolute top-2.5 right-2.5 z-20 flex flex-wrap items-center justify-end gap-1"
      >
        <button
          type="button"
          aria-label={t("memoryGraph.zoomOut")}
          onClick={() =>
            setOrbit((prev) => ({ ...prev, zoom: Math.max(0.65, +(prev.zoom * 0.89).toFixed(3)) }))
          }
          className={CTL_BTN}
        >
          <ZoomOut size={12} />
        </button>
        <button
          type="button"
          aria-label={t("memoryGraph.zoomIn")}
          onClick={() =>
            setOrbit((prev) => ({ ...prev, zoom: Math.min(1.85, +(prev.zoom * 1.12).toFixed(3)) }))
          }
          className={CTL_BTN}
        >
          <ZoomIn size={12} />
        </button>
        <button
          type="button"
          aria-label={t("memoryGraph.rotateLeft")}
          onClick={() => setOrbit((prev) => ({ ...prev, rotY: prev.rotY - 0.35 }))}
          className={CTL_BTN}
        >
          <RotateCcw size={12} />
        </button>
        <button
          type="button"
          aria-label={t("memoryGraph.rotateRight")}
          onClick={() => setOrbit((prev) => ({ ...prev, rotY: prev.rotY + 0.35 }))}
          className={CTL_BTN}
        >
          <RotateCw size={12} />
        </button>
        <button
          type="button"
          aria-pressed={autoOrbit && !reducedMotion}
          disabled={reducedMotion}
          aria-label={t("memoryGraph.autoOrbit")}
          onClick={() => setAutoOrbit((prev) => !prev)}
          className={`${CTL_BTN} ${
            autoOrbit && !reducedMotion ? "border-cyan-300/50 bg-cyan-500/20 text-cyan-100" : ""
          }`}
        >
          <Orbit size={12} />
        </button>
        <button
          type="button"
          aria-label={t("memoryGraph.resetView")}
          onClick={() => {
            setAutoOrbit(false);
            setOrbit(DEFAULT_ORBIT);
          }}
          className={CTL_BTN}
        >
          <span className="text-[10.5px]">{t("memoryGraph.resetView")}</span>
        </button>
      </div>

      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
        {projected.map(({ node, sx, sy, orbRadius, compact }) => {
          const isSel = node.id === activeSelectedId;
          const isHov = node.id === activeHoveredId;
          const isNb = neighborIds.has(node.id);
          const dimmed = Boolean(focusId) && !isSel && !isHov && !isNb;
          const dy = Math.ceil(orbRadius) + 14;
          return (
            <button
              key={node.id}
              type="button"
              data-testid="team-memory-node"
              aria-label={node.title}
              data-node-kind={node.kind}
              onClick={() => onSelect(node.id)}
              onPointerEnter={() => {
                if (!dragRef.current.active) setHoveredId(node.id);
              }}
              onPointerLeave={() => setHoveredId((prev) => (prev === node.id ? undefined : prev))}
              onFocus={() => setHoveredId(node.id)}
              onBlur={() => setHoveredId((prev) => (prev === node.id ? undefined : prev))}
              style={{
                left: `${sx}px`,
                top: `${sy}px`,
                transform: "translate(-50%, -50%)",
                zIndex: isSel || isHov ? 30 : isNb ? 22 : 10,
              }}
              className="pointer-events-auto absolute h-6 w-6 rounded-full focus:outline-none"
            >
              <span
                style={{ transform: `translate(-50%, calc(-50% + ${dy}px))` }}
                className={`${compact ? (isSel || isHov ? "pointer-events-none" : "sr-only") : "pointer-events-auto"} absolute top-1/2 left-1/2 max-w-[144px] truncate rounded-md border px-1.5 py-0.5 text-[10.5px] leading-tight whitespace-nowrap backdrop-blur-md transition-opacity duration-200 motion-reduce:transition-none ${
                  dimmed ? "opacity-35" : "opacity-100"
                } ${
                  isSel || isHov
                    ? "border-white/60 bg-[#111931]/95 font-semibold text-white"
                    : isNb
                      ? "border-amber-300/55 bg-[#1b160c]/90 text-amber-100"
                      : node.kind === "relation"
                        ? "border-amber-400/45 bg-[#1a1409]/85 text-amber-100"
                        : "border-white/14 bg-[#080b14]/80 text-slate-200 hover:border-white/30"
                }`}
              >
                {node.title}
              </span>
            </button>
          );
        })}
      </div>

      <div className="pointer-events-none absolute right-2.5 bottom-2 left-2.5 z-10 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-400">
        <div className="rounded-lg border border-white/10 bg-[#070a14]/80 px-2.5 py-1 backdrop-blur-md">
          <span className="font-mono text-slate-200">
            {t("memoryGraph.stats", { nodes: nodes.length, edges: edges.length })}
          </span>
          {focusId && neighborIds.size > 0 && (
            <span className="ml-2 text-amber-200">
              · {t("memoryGraph.linked", { count: neighborIds.size })}
            </span>
          )}
        </div>
        <div className="hidden rounded-lg border border-white/10 bg-[#070a14]/78 px-2.5 py-1 font-mono backdrop-blur-md sm:block">
          {Math.round(((orbit.rotY * 180) / Math.PI) % 360)}° / {Math.round(orbit.zoom * 100)}%
        </div>
      </div>
    </div>
  );
}
