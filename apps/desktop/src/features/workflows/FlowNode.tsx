import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { CheckCircle2, XCircle } from "lucide-react";
import { memo } from "react";
import { NODE_SPECS, type NodeRunStatus, type NodeType } from "@agentdesk/workflow/dsl";
import { Badge, StatusDot, cn } from "@agentdesk/ui";
import { NODE_COLOR, NODE_HANDLES, NODE_ICON } from "./nodeMeta";

export type FlowNodeData = {
  kind: NodeType;
  label: string;
  config: Record<string, unknown>;
  status?: NodeRunStatus;
};
export type FlowNode = Node<FlowNodeData, "wf">;

function summary(kind: NodeType, config: Record<string, unknown>): string {
  const first = NODE_SPECS[kind].fields[0];
  const value = first ? config[first.key] : undefined;
  return typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value);
}

export const FlowNodeView = memo(function FlowNodeView({ data, selected }: NodeProps<FlowNode>) {
  const spec = NODE_SPECS[data.kind];
  const Icon = NODE_ICON[data.kind];
  const color = NODE_COLOR[spec.group] ?? "#007AFF";
  const handles = NODE_HANDLES[data.kind];
  const text = summary(data.kind, data.config);

  return (
    <div
      className={cn(
        "ad-wf-node",
        selected && "is-selected",
        data.status === "running" && "is-running",
        data.status === "succeeded" && "is-succeeded",
        data.status === "failed" && "is-failed",
        data.status === "skipped" && "opacity-50",
      )}
    >
      <div
        className="ad-wf-node-bar"
        style={{
          background: `linear-gradient(90deg, ${color}, color-mix(in srgb, ${color} 45%, transparent))`,
        }}
      />

      {data.kind !== "start" ? <Handle type="target" position={Position.Left} /> : null}

      <div className="flex items-center gap-2.5 px-3 pt-2.5 pb-2">
        <span
          className="grid h-7 w-7 shrink-0 place-items-center rounded-[9px] text-white shadow-sm"
          style={{
            background: `linear-gradient(135deg, ${color}, color-mix(in srgb, ${color} 72%, #0f172a))`,
            boxShadow: `inset 0 1px 0 rgba(255,255,255,0.35), 0 4px 10px -4px ${color}80`,
          }}
        >
          <Icon className="h-3.5 w-3.5" strokeWidth={2.1} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="truncate text-[12.5px] font-semibold tracking-tight text-fg">
              {data.label}
            </p>
            {data.status === "running" ? (
              <StatusDot status="running" className="ml-auto h-2 w-2" />
            ) : data.status === "succeeded" ? (
              <CheckCircle2 className="ml-auto h-3.5 w-3.5 shrink-0 text-success" />
            ) : data.status === "failed" ? (
              <XCircle className="ml-auto h-3.5 w-3.5 shrink-0 text-danger" />
            ) : null}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5">
            <Badge className="px-1.5 py-0 text-[9.5px] leading-3.5">{spec.group}</Badge>
            <span className="truncate text-[10.5px] text-subtle">{spec.title}</span>
          </div>
        </div>
      </div>

      {text ? (
        <p className="mx-3 mb-2.5 line-clamp-2 rounded-lg border border-border/60 bg-surface-2/75 px-2.5 py-1.5 font-mono text-[10.5px] leading-4 text-muted">
          {text}
        </p>
      ) : null}

      {handles ? (
        <div className="border-t border-border/70 px-3 py-1.5">
          {handles.map((h) => (
            <div
              key={h.id}
              className="relative flex h-6 items-center justify-end text-[10.5px] font-medium text-muted"
            >
              {h.label}
              <Handle
                id={h.id}
                type="source"
                position={Position.Right}
                className="!-right-[13px]"
                style={{ top: "50%" }}
              />
            </div>
          ))}
        </div>
      ) : data.kind !== "end" ? (
        <Handle type="source" position={Position.Right} />
      ) : null}
    </div>
  );
});
