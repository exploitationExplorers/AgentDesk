import { GlassSurface } from "@agentdesk/ui";
import { GitBranch, Waves } from "lucide-react";
export function ImpactTrail({
  title,
  items,
  empty,
}: {
  title: string;
  items: { id: string; label: string; detail: string; active: boolean }[];
  empty: string;
}) {
  return (
    <GlassSurface className="tide-w">
      <div className="tide-h">
        <Waves size={15} />
        <b>{title}</b>
      </div>
      {items.length ? (
        <ol className="tide-l">
          {items.map((i) => (
            <li key={i.id} className={i.active ? "tide-r tide-a" : "tide-r"}>
              <i>
                <GitBranch size={12} />
              </i>
              <div>
                <b>{i.label}</b>
                <span>{i.detail}</span>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <div className="tide-e">{empty}</div>
      )}
    </GlassSurface>
  );
}
