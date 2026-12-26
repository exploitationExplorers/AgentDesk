import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MemoryOrbits } from "./MemoryOrbits";
import { Orbit, RotateCcw, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import type { OrbitNode, OrbitEdge } from "./team-memory-graph-projection";
import {
  collectTeamNeighborIds,
  drawTeamMemoryNebulaFrame,
  projectTeamGraphNodes3D,
} from "./team-memory-graph-projection";

interface TeamMemoryGraphCanvasProps {
  camera?: MemoryCamera;
  saveCamera?: (value: MemoryCamera) => void;
  nodes: readonly OrbitNode[];
  edges: readonly OrbitEdge[];
  selectedId?: string;
  onSelect: (id: string) => void;
}

const DEFAULT_ORBIT = { rotY: 0.24, rotX: 0.14, zoom: 1 };
export interface MemoryCamera {
  orbit: typeof DEFAULT_ORBIT;
  brain: boolean;
  expandedGroup?: string;
}
const CTL_BTN =
  "inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#090d1a]/82 px-2 py-1 text-[11px] text-slate-200 backdrop-blur-md hover:bg-white/10 disabled:opacity-40";

export function TeamMemoryGraphCanvas({
  camera,
  saveCamera,
  nodes,
  edges,
  selectedId,
  onSelect,
}: TeamMemoryGraphCanvasProps) {
  const { t } = useTranslation("team");
  const [brain, setBrain] = useState(camera?.brain ?? false);
  const [expandedGroup, setExpandedGroup] = useState<string | undefined>(camera?.expandedGroup);
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });
  const timeRef = useRef(0);

  const [hoveredId, setHoveredId] = useState<string>();
  const [orbit, setOrbit] = useState(camera?.orbit ?? DEFAULT_ORBIT);
  useEffect(() => {
    saveCamera?.({ orbit, brain, expandedGroup });
  }, [orbit, brain, expandedGroup, saveCamera]);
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

  const groups = useMemo(() => {
    if (nodes.length <= (size.width < 520 ? 7 : 12) * orbit.zoom) return [];
    const grouped = new Map<string, OrbitNode[]>();
    for (const node of nodes) {
      const list = grouped.get(node.kind) ?? [];
      list.push(node);
      grouped.set(node.kind, list);
    }
    return [...grouped.values()];
  }, [nodes, size.width, orbit.zoom]);
  const display = useMemo(
    () =>
      !groups.length
        ? nodes
        : groups.flatMap((group) =>
            group[0]!.kind === expandedGroup ||
            group.some((n) => n.id === selectedId) ||
            group.length === 1
              ? group
              : [
                  {
                    ...group[0]!,
                    id: "cluster:" + group[0]!.kind,
                    title: t("memoryGraph.cluster", { count: group.length }),
                  },
                ],
          ),
    [groups, nodes, expandedGroup, selectedId, t],
  );
  const projected = useMemo(
    () =>
      projectTeamGraphNodes3D(
        display,
        size.width,
        size.height,
        orbit.rotY,
        orbit.rotX,
        orbit.zoom,
        brain,
      ),
    [display, size.width, size.height, orbit.rotY, orbit.rotX, orbit.zoom, brain],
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
        brain,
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
      raf = requestAnimationFrame(tick);
      if (now - prev < 30) return;
      prev = now;
      draw(dt);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [
    brain,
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
      className="flux-map relative h-[340px] overflow-hidden rounded-2xl border border-white/12 bg-[#04060c] select-none sm:h-[390px]"
    >
      <canvas
        ref={canvasRef}
        className="absolute inset-0 block h-full w-full cursor-grab active:cursor-grabbing"
      />

      <MemoryOrbits brain={brain} />
      <div className="absolute left-3 top-3 z-40 flex gap-1 text-xs">
        {[false, true].map((view) => (
          <button
            key={String(view)}
            type="button"
            aria-pressed={brain === view}
            style={{
              color: brain === view ? "#93fff8" : undefined,
              background: brain === view ? "#1e5965" : undefined,
            }}
            onClick={() => setBrain(view)}
          >
            {t(view ? "memoryGraph.brain" : "memoryGraph.galaxy")}
          </button>
        ))}
      </div>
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
            setExpandedGroup(undefined);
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
          const diameter = compact ? 24 : Math.max(24, orbRadius * 2);
          return (
            <button
              key={node.id}
              type="button"
              data-testid={node.personalKind ? "personal-memory-node" : "team-memory-node"}
              aria-label={node.title}
              data-node-kind={node.personalKind ?? node.kind}
              aria-pressed={isSel}
              onClick={() =>
                node.id.startsWith("cluster:") ? setExpandedGroup(node.kind) : onSelect(node.id)
              }
              onPointerEnter={() => {
                if (!dragRef.current.active) setHoveredId(node.id);
              }}
              onPointerLeave={() => setHoveredId((prev) => (prev === node.id ? undefined : prev))}
              onFocus={() => setHoveredId(node.id)}
              onBlur={() => setHoveredId((prev) => (prev === node.id ? undefined : prev))}
              style={{
                width: diameter,
                height: diameter,
                opacity: dimmed ? 0.82 : 1,
                left: `${sx}px`,
                top: `${sy}px`,
                transform: "translate(-50%, -50%)",
                zIndex: isSel || isHov ? 30 : isNb ? 22 : 10,
              }}
              className="flux-planet pointer-events-auto"
            >
              <span className={compact && !isSel && !isHov ? "sr-only" : undefined}>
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
