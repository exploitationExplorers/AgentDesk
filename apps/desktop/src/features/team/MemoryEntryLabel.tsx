import { useTranslation } from "react-i18next";
import type { OrbitNode } from "./team-memory-graph-projection";
interface EntryLabelProps {
  node: OrbitNode;
  index: number;
  branch: boolean;
  hidden: boolean;
}
export function MemoryEntryLabel({ node, index, branch, hidden }: EntryLabelProps) {
  const { t, i18n } = useTranslation("team");
  return (
    <>
      {branch && (
        <span className="atlas-index" aria-hidden="true">
          {String(index + 1).padStart(2, "0")}
        </span>
      )}
      <span className={hidden ? "sr-only" : undefined}>
        {node.population ? (
          <>
            <span className="sr-only">{node.title}</span>
            <span aria-hidden="true">
              {node.population} ·{" "}
              {node.personalKind
                ? t(`memoryAtlas.${node.personalKind}`)
                : t(`memoryGraph.kinds.${node.kind}`)}
            </span>
          </>
        ) : (
          <>
            {node.title}
            <small>
              {node.personalKind
                ? t(`memoryAtlas.${node.personalKind}`)
                : t(`memoryGraph.kinds.${node.kind}`)}
              {branch &&
                node.recordedAt &&
                " · " +
                  new Date(node.recordedAt).toLocaleDateString(i18n.language, {
                    month: "short",
                    day: "numeric",
                  })}
              {node.degree ? " · " + node.degree : ""}
            </small>
          </>
        )}
      </span>
    </>
  );
}
