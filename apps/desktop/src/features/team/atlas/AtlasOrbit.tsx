import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  ArrowRight,
  Braces,
  Boxes,
  BookCheck,
  UsersRound,
  PanelTop,
  Database,
  Minus,
  Plus,
  LocateFixed,
} from "lucide-react";
import type { AtlasNode, AtlasSource } from "@agentdesk/shared";
import { OrbitCanvas } from "../command/OrbitCanvas";

const icons = {
  api: Braces,
  role: UsersRound,
  entity: Boxes,
  page: PanelTop,
  field: Database,
  rule: BookCheck,
  topic: Boxes,
};
function Sky() {
  return (
    <svg className="ba-sky" viewBox="0 0 800 480" aria-hidden="true">
      <>
        <defs>
          <radialGradient id="ba-glow" cx="50%" cy="50%" r="55%">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.28" />
            <stop offset="50%" stopColor="#0284c7" stopOpacity="0.1" />
            <stop offset="100%" stopColor="#0284c7" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="ba-ring" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#67e8f9" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.12" />
          </linearGradient>
        </defs>
        <rect width="800" height="480" fill="url(#ba-glow)" />
        <g fill="none" stroke="url(#ba-ring)">
          <circle cx="400" cy="240" r="82" />
          <circle cx="400" cy="240" r="148" strokeDasharray="6 6" />
          <circle cx="400" cy="240" r="216" strokeDasharray="2 8" opacity="0.65" />
        </g>
      </>
    </svg>
  );
}

export function AtlasOrbit({
  topic,
  nodes,
  sources,
  selected,
  choose,
}: {
  topic: AtlasNode;
  nodes: AtlasNode[];
  sources: AtlasSource[];
  selected: string;
  choose: (node: AtlasNode) => void;
}) {
  const { t } = useTranslation("team");
  const [zoom, scale] = useState(1);
  const [page, turn] = useState(0);
  const pages = Math.max(1, Math.ceil(nodes.length / 6));
  const current = Math.min(page, pages - 1);
  const slice = nodes.slice(current * 6, current * 6 + 6);
  const positions = slice.map((node, i) => {
    const angle =
      (i / Math.max(slice.length, 1)) * 2 * Math.PI + (slice.length % 2 ? -Math.PI / 2 : 0);
    const refs = node.references.flatMap((r) => sources.filter((s) => s.id === r.sourceId));
    const pending = refs.some((s) => s.versions.at(-1)?.status === "pending");
    const conflict = refs.some((s) => s.conflicts.includes(node.label));
    return { node, x: 50 + 35 * Math.cos(angle), y: 48 + 34 * Math.sin(angle), pending, conflict };
  });
  return (
    <div className="ba-orbit">
      <div className="ba-stage" style={{ scale: zoom }}>
        <Sky />
        <svg className="ba-links" aria-hidden="true">
          {positions.map(({ node, x, y, pending, conflict }) => (
            <line
              key={node.id}
              x1="50%"
              y1="48%"
              x2={x + "%"}
              y2={y + "%"}
              stroke={conflict ? "#ffbd68" : node.id === selected ? "#4cf3dc" : "#65cbff"}
              strokeWidth={node.id === selected ? 1.8 : 1}
              strokeDasharray={pending ? "5 6" : undefined}
              opacity={node.id === selected ? 1 : 0.5}
            />
          ))}
        </svg>
        <button
          className="ba-sun"
          aria-pressed={topic.id === selected}
          onClick={() => choose(topic)}
        >
          <OrbitCanvas scale={2.25} />
          <strong>{topic.label}</strong>
        </button>
        {positions.map(({ node, x, y, pending, conflict }) => {
          const Icon = icons[node.kind];
          return (
            <div className="ba-planet" key={node.id} style={{ left: x + "%", top: y + "%" }}>
              <button
                className={"ba-node " + (conflict ? "is-conflict" : "")}
                data-kind={node.kind}
                aria-label={node.label}
                title={node.label}
                aria-pressed={node.id === selected}
                onClick={() => choose(node)}
              >
                <Icon size={23} strokeWidth={1.7} />
                {pending && <i />}
              </button>
              <span>{node.label}</span>
            </div>
          );
        })}
      </div>
      <div className="ba-tools">
        {pages > 1 && (
          <>
            <button
              aria-label={t("graph.prev")}
              disabled={!current}
              onClick={() => turn(current - 1)}
            >
              <ArrowLeft size={15} />
            </button>
            <span>
              {current + 1} / {pages}
            </span>
            <button
              aria-label={t("graph.next")}
              disabled={current === pages - 1}
              onClick={() => turn(current + 1)}
            >
              <ArrowRight size={15} />
            </button>
          </>
        )}
        <button
          aria-label={t("graph.zoomOut")}
          disabled={zoom <= 0.8}
          onClick={() => scale(Math.max(0.8, zoom - 0.1))}
        >
          <Minus size={16} />
        </button>
        <button aria-label={t("graph.center")} onClick={() => scale(1)}>
          <LocateFixed size={16} />
        </button>
        <button
          aria-label={t("graph.zoomIn")}
          disabled={zoom >= 1.1}
          onClick={() => scale(Math.min(1.1, zoom + 0.1))}
        >
          <Plus size={16} />
        </button>
      </div>
    </div>
  );
}
