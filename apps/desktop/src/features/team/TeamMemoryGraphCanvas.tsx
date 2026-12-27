import { useMemoryGestures } from "./use-memory-gestures";
import { MemoryEntryLabel } from "./MemoryEntryLabel";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MemoryLegend } from "./MemoryLegend";
import { MemoryViewControls } from "./MemoryViewControls";
import {
  constellation,
  memoryBranch,
  memoryConstellations,
  recallWave,
} from "./memory-constellations";

import { useMemoryEscape, useMemorySurface, useMemoryFrame } from "./use-memory-frame";
import { memoryLayout } from "./team-memory-hit-layout";
import "./memory-atlas.css";
import "./memory-branch.css";
import "./memory-neural.css";
import { MemoryFinish } from "./memory-finish";
import { categorySlots, fanDelay } from "./memory-neural-motion";
import type { OrbitNode, OrbitEdge } from "./team-memory-graph-projection";
import { collectTeamNeighborIds, projectTeamGraphNodes3D } from "./team-memory-graph-projection";

interface TeamMemoryGraphCanvasProps {
  camera?: MemoryCamera;
  saveCamera?: (value: MemoryCamera) => void;
  nodes: readonly OrbitNode[];
  edges: readonly OrbitEdge[];
  selectedId?: string;
  onSelect: (id?: string) => void;
}

const DEFAULT_ORBIT = { rotY: 0.24, rotX: 0.14, zoom: 1 };
export interface MemoryCamera {
  orbit: typeof DEFAULT_ORBIT;
  brain: boolean;
  expandedGroup?: string;
  labels?: boolean;
  highlight?: string;
}
export function TeamMemoryGraphCanvas({
  camera,
  saveCamera,
  nodes,
  edges,
  selectedId,
  onSelect,
}: TeamMemoryGraphCanvasProps) {
  const { t } = useTranslation("team");
  const [paused, pause] = useState(false);
  const surface = useMemorySurface();
  const { size, canvasRef, containerRef, reducedMotion, visible } = surface;
  const [brain, setBrain] = useState(camera?.brain ?? false);
  const [expandedGroup, setExpandedGroup] = useState<string | undefined>(camera?.expandedGroup);
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });

  const previous = useRef(new Map<string, number>());
  const pulse = useRef<{ until: number; ids: Set<string> } | undefined>(undefined);
  useEffect(() => {
    const ids = recallWave(nodes, edges, previous.current);
    for (const n of nodes)
      if (n.recalls !== undefined && n.recalls < (previous.current.get(n.id) ?? 0))
        pulse.current = undefined;
    previous.current = new Map(
      nodes.filter((n) => n.recalls !== undefined).map((n) => [n.id, n.recalls ?? 0]),
    );
    if (!previous.current.size) pulse.current = undefined;
    if (ids.size) pulse.current = { ids, until: performance.now() + 3500 };
  }, [nodes, edges]);

  const [hoveredId, setHoveredId] = useState<string>();
  const [labels, setLabels] = useState(camera?.labels ?? true);
  const [kind, setKind] = useState(camera?.highlight);
  const highlight = nodes.some((n) => constellation(n) === kind) ? kind : undefined;
  const [orbit, setOrbit] = useState(camera?.orbit ?? DEFAULT_ORBIT);
  useEffect(() => {
    saveCamera?.({ orbit, brain, expandedGroup, labels, highlight });
  }, [orbit, brain, expandedGroup, labels, highlight, saveCamera]);
  const [autoOrbit, setAutoOrbit] = useState(false);
  const branchNodes = useMemo(
    () => memoryBranch(nodes, brain ? undefined : expandedGroup, selectedId),
    [nodes, brain, expandedGroup, selectedId],
  );
  const category = branchNodes === nodes ? undefined : expandedGroup;
  const sample = category ? branchNodes[0] : undefined;
  const title = sample
    ? sample.personalKind
      ? t(`memoryAtlas.${sample.personalKind}`)
      : t(`memoryGraph.kinds.${sample.kind}`)
    : undefined;
  const display = useMemo(
    () =>
      memoryConstellations(
        branchNodes,
        edges,
        (size.width < 520 ? 7 : 12) * orbit.zoom,
        (count, n) => {
          const category = n.personalKind
            ? t(`memoryAtlas.${n.personalKind}`)
            : t(`memoryGraph.kinds.${n.kind}`);
          return category + " · " + t("memoryGraph.cluster", { count });
        },
        expandedGroup,
        selectedId,
      ),
    [branchNodes, edges, size.width, orbit.zoom, expandedGroup, selectedId, t],
  );
  const nodeIds = useMemo(() => new Set(display.nodes.map((node) => node.id)), [display]);
  const activeHoveredId = hoveredId && nodeIds.has(hoveredId) ? hoveredId : undefined;
  const activeSelectedId = selectedId && nodeIds.has(selectedId) ? selectedId : undefined;
  const focusId = activeHoveredId ?? (highlight ? undefined : activeSelectedId);
  const neighborIds = useMemo(
    () => collectTeamNeighborIds(focusId, display.edges),
    [focusId, display],
  );

  useEffect(() => {
    setHoveredId(undefined);
  }, [activeSelectedId]);

  useEffect(() => {
    if (!autoOrbit || paused || reducedMotion || !visible) return;
    const timer = window.setInterval(() => {
      if (dragRef.current.active) return;
      setOrbit((prev) => ({ ...prev, rotY: prev.rotY + 0.012 }));
    }, 45);
    return () => window.clearInterval(timer);
  }, [autoOrbit, paused, reducedMotion, visible]);

  const branch = !!(brain || highlight || activeSelectedId || category);
  const layout = memoryLayout(size.width, size.height, display.nodes.length, branch, orbit.zoom);

  const finish = useContext(MemoryFinish);
  const legendRef = useRef<HTMLDivElement>(null);
  const groups = categorySlots(
    [...new Set(nodes.map(constellation))].sort(),
    category ?? highlight,
  );
  const hub =
    finish === "silver" &&
    !branch &&
    nodes.length > 4 &&
    groups.length > 1 &&
    size.width >= 800 &&
    size.height >= Math.max(440, groups.length * 86);
  useMemoryEscape(containerRef, !!category || !!activeSelectedId, () =>
    activeSelectedId ? onSelect() : overview(),
  );
  const projected = useMemo(
    () =>
      projectTeamGraphNodes3D(
        display.nodes,
        size.width,
        size.height,
        orbit.rotY,
        orbit.rotX,
        orbit.zoom,
        branch,
      ),
    [display, size.width, size.height, orbit.rotY, orbit.rotX, orbit.zoom, branch],
  );

  const listRef = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState(0);
  const jumpTo = display.nodes.findIndex((n) =>
    activeSelectedId ? n.id === activeSelectedId : constellation(n) === highlight,
  );
  const inset = layout.scrolling ? layout.top - 22 : 0;
  const left = layout.scrolling ? size.width * (layout.split ? 0.603 : 0.32) : 0;
  useEffect(() => {
    const list = listRef.current;
    if (!list || !layout.scrolling) return;
    const row = list.children.item(jumpTo);
    if (row instanceof HTMLElement) {
      const top = row.offsetTop - list.scrollTop;
      if (top < 20 || top > list.clientHeight - 20) list.scrollTop = row.offsetTop - 22;
    } else list.scrollTop = 0;
  }, [jumpTo, layout.scrolling, layout.span, highlight]);
  const entries = layout.scrolling
    ? projected
        .map((p) => ({ ...p, sy: p.sy - scroll }))
        .filter((p) => p.sy >= layout.top - 12 && p.sy <= layout.bottom + 12)
    : projected;

  useMemoryFrame(
    surface,
    {
      layout,
      projected: hub ? [] : entries,
      edges: display.edges,
      focusId,
      highlight: category ?? highlight,
      groups,
      hub,
      zoom: orbit.zoom,
      legend: legendRef,
      rotX: orbit.rotX,
      rotY: orbit.rotY,
    },
    pulse,
    paused,
  );

  const focus = display.nodes.find((n) => n.id === focusId);
  function overview() {
    setBrain(false);
    setKind(undefined);
    setExpandedGroup(undefined);
    setHoveredId(undefined);
    if (selectedId) onSelect();
  }
  const personal = !!nodes[0]?.personalKind;
  const gestures = useMemoryGestures(canvasRef, dragRef, setOrbit, () => setHoveredId(undefined));
  return (
    <div
      ref={containerRef}
      {...gestures}
      data-split={layout.split}
      data-hub={hub}
      data-neural={finish === "silver"}
      data-list={layout.list}
      data-paused={paused}
      className="flux-map memory-atlas relative overflow-hidden select-none"
    >
      <canvas
        aria-hidden="true"
        ref={canvasRef}
        className="absolute inset-0 block h-full w-full cursor-grab active:cursor-grabbing"
      />
      <div className="atlas-heading">
        {branch && (
          <button
            type="button"
            className="atlas-back"
            aria-label={t("memoryAtlas.overview")}
            onClick={overview}
          >
            {t("memoryAtlas.overview")}
          </button>
        )}
        {title ? <h2>{title}</h2> : personal && <h2>{t("memoryAtlas.personalTitle")}</h2>}
        {!branch && (
          <span>{t("memoryGraph.stats", { nodes: nodes.length, edges: edges.length })}</span>
        )}
      </div>
      <MemoryViewControls
        paused={paused}
        pause={() => pause((v) => !v)}
        brain={branch}
        view={(next) => {
          setBrain(next);
          setKind(undefined);
          setExpandedGroup(undefined);
          if (!next && selectedId) onSelect();
        }}
        auto={autoOrbit}
        reduced={reducedMotion}
        labels={labels}
        toggleLabels={() => setLabels((prev) => !prev)}
        zoom={(inward) =>
          setOrbit((prev) => ({
            ...prev,
            zoom: Math.max(0.65, Math.min(1.85, +(prev.zoom * (inward ? 1.12 : 0.89)).toFixed(3))),
          }))
        }
        rotate={(right) =>
          setOrbit((prev) => ({ ...prev, rotY: prev.rotY + (right ? 0.35 : -0.35) }))
        }
        toggle={() => setAutoOrbit((prev) => !prev)}
        reset={() => {
          setKind(undefined);
          setExpandedGroup(undefined);
          setBrain(false);
          if (selectedId) onSelect();
          setAutoOrbit(false);
          setOrbit(DEFAULT_ORBIT);
        }}
      />
      {layout.split && (
        <div className="atlas-branch-title" style={{ top: layout.top - 49 }}>
          {title ?? t("memoryGraph.brain")} <b>{display.nodes.length}</b>
        </div>
      )}
      <div
        ref={listRef}
        className="atlas-entries absolute z-10"
        data-scroll={layout.scrolling}
        style={{
          top: inset,
          left,
          right: 0,
          bottom: layout.scrolling ? size.height - layout.bottom - 22 : 0,
        }}
        onScroll={(event) => setScroll(event.currentTarget.scrollTop)}
      >
        {!hub &&
          projected.map(({ node, sx, sy, orbRadius, compact }, index) => {
            const isSel = node.id === activeSelectedId;
            const isHov = node.id === activeHoveredId;
            const isNb = neighborIds.has(node.id);
            const dimmed = focusId
              ? !isSel && !isHov && !isNb
              : !!highlight && highlight !== constellation(node);
            const diameter = branch ? 40 : compact ? 24 : Math.max(28, orbRadius * 2);
            return (
              <button
                key={node.id}
                type="button"
                data-testid={node.personalKind ? "personal-memory-node" : "team-memory-node"}
                aria-label={node.title}
                data-node-kind={constellation(node)}
                data-compact={compact}
                title={node.title}
                data-recalled={!!node.recalls}
                aria-pressed={isSel}
                onClick={() => {
                  setKind(undefined);
                  if (node.population) {
                    setBrain(true);
                    setExpandedGroup(constellation(node));
                    setKind(constellation(node));
                    if (selectedId) onSelect();
                  } else onSelect(node.id);
                }}
                onPointerMove={() => {
                  if (!dragRef.current.active) setHoveredId(node.id);
                }}
                onPointerLeave={() => setHoveredId((prev) => (prev === node.id ? undefined : prev))}
                onFocus={() => setHoveredId(node.id)}
                onBlur={() => setHoveredId((prev) => (prev === node.id ? undefined : prev))}
                style={{
                  width: branch ? size.width * (layout.split ? 0.335 : 0.55) : diameter,
                  animationDelay: branch
                    ? (finish === "silver" && !layout.scrolling
                        ? fanDelay(index, projected.length) * 1000 + 270
                        : 250 + Math.min(index, 12) * 34) + "ms"
                    : undefined,
                  height: diameter,
                  opacity: dimmed ? 0.63 : 1,
                  left: sx - left,
                  top: sy - inset,
                  transform: branch ? "translate(-8px,-50%)" : "translate(-50%, -50%)",
                  zIndex: isSel || isHov ? 30 : isNb ? 22 : 10,
                }}
                className="atlas-node pointer-events-auto"
              >
                <MemoryEntryLabel
                  node={node}
                  index={index}
                  branch={branch}
                  hidden={(compact || !labels) && !isSel && !isHov}
                />
              </button>
            );
          })}
      </div>

      <MemoryLegend
        nodes={nodes}
        legendRef={legendRef}
        height={size.height}
        groups={groups}
        hub={hub}
        width={size.width}
        layout={layout}
        active={highlight}
        current={category}
        onChange={(value) => {
          if (selectedId) onSelect();
          setBrain(false);
          setExpandedGroup(value);
          setKind(value);
          setHoveredId(undefined);
        }}
      />
      <div className="atlas-caption">
        <span>{Math.round(orbit.zoom * 100)}%</span>
      </div>
      <div className="atlas-readout">
        {focus ? (
          <>
            <strong>
              {focus.personalKind
                ? t(`memoryAtlas.${focus.personalKind}`)
                : t(`memoryGraph.kinds.${focus.kind}`)}
            </strong>
            <span>{focus.title}</span>
            {neighborIds.size > 0 && (
              <small>{t("memoryGraph.linked", { count: neighborIds.size })}</small>
            )}
            {!!focus.recalls && <small>{t("memoryAtlas.recalls", { count: focus.recalls })}</small>}
          </>
        ) : (
          <span>{t(personal ? "memoryAtlas.key" : "memoryAtlas.teamKey")}</span>
        )}
      </div>
    </div>
  );
}
