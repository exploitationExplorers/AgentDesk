import {
  Layers,
  FileText,
  Network,
  BookOpen,
  Milestone,
  Lightbulb,
  Sparkles,
  History,
  Target,
  CheckSquare,
  Bell,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { constellation } from "./memory-constellations";
import type { OrbitNode } from "./team-memory-graph-projection";
import type { Ref } from "react";
import { moduleTarget } from "./memory-neural-motion";
import { branchAnchor, type MemoryLayout } from "./team-memory-hit-layout";

const icons = {
  document: FileText,
  experience: Sparkles,
  delivery: CheckSquare,
  relation: Network,
  decision: Lightbulb,
  preference: Target,
  habit: History,
  trigger: Bell,
  entity: BookOpen,
  forecast: Layers,
  milestone: Milestone,
};
interface Props {
  nodes: readonly OrbitNode[];
  layout: MemoryLayout;
  width: number;
  height: number;
  groups: string[];
  hub: boolean;
  legendRef: Ref<HTMLDivElement>;
  active?: string;
  current?: string;
  onChange: (value?: string) => void;
}
export function MemoryLegend({
  nodes,
  active,
  current,
  onChange,
  layout,
  width,
  height,
  groups,
  hub,
  legendRef,
}: Props) {
  const { t } = useTranslation("team");
  const categories = new Map<string, { node: OrbitNode; count: number }>();
  for (const node of nodes) {
    const id = constellation(node);
    categories.set(id, { node, count: (categories.get(id)?.count ?? 0) + 1 });
  }
  return (
    <div ref={legendRef} role="group" aria-label={t("memoryAtlas.legend")} className="atlas-legend">
      {groups.map((key, i) => {
        const { node, count } = categories.get(key)!;
        const Icon = icons[constellation(node)];
        const anchor = hub
          ? moduleTarget(width, height, i, groups.length, 1, 0)
          : branchAnchor(width, layout, i, categories.size, key === (current ?? active));
        const tall =
          hub ||
          (layout.split && layout.span / Math.max(1, groups.length - 1) > 62 && width >= 760);
        return (
          <button
            type="button"
            key={key}
            data-tall={tall}
            style={
              layout.split || hub
                ? {
                    top: 0,
                    left: 0,
                    width: anchor.card,
                    height: tall
                      ? 60
                      : Math.min(44, layout.span / Math.max(1, groups.length - 1) - 3),
                  }
                : undefined
            }
            aria-pressed={key === active}
            data-current={key === current}
            onClick={() => onChange(key === active ? undefined : key)}
          >
            {(layout.split || hub) && <Icon size={14} aria-hidden="true" />}
            <span className="atlas-category">
              {node.personalKind
                ? t(`memoryAtlas.${node.personalKind}`)
                : t(`memoryGraph.kinds.${node.kind}`)}
            </span>
            <span className="atlas-count">{count}</span>
          </button>
        );
      })}
    </div>
  );
}
