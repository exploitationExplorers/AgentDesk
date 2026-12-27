import { useChatRecall } from "./recall/use-chat-recall";
import { recallLights } from "./memory-constellations";
import { ExperienceImpactButton } from "./ExperienceImpactButton";
import { ChatRecallImpact } from "./recall/ChatRecallImpact";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { MessagesSquare, History, ArrowUpRight, Radio } from "lucide-react";
import {
  TeamMemoryTimeline,
  teamExperienceSourcePrefix,
  teamSopSourcePrefix,
  type TeamDetail,
  type TeamMemoryGraph,
  type TeamMemoryGraphNode,
} from "@agentdesk/shared";
import { MemoryOrbits } from "./MemoryOrbits";
import { TeamMemoryGraphCanvas, type MemoryCamera } from "./TeamMemoryGraphCanvas";
import { TeamMemoryEvidenceCard, formatTeamMemoryTimestamp } from "./TeamMemoryEvidenceCard";
import { teamRequest } from "./team-api";
import { useTeamRecall } from "./use-team-recall";

interface Props {
  team: TeamDetail;
  token: string;
  graph: TeamMemoryGraph;
  selectedId?: string;
  select: (id?: string) => void;
  track?: { taskId?: string; times?: string[] };
  seek: (iso: string, taskId?: string, times?: string[]) => void;
  before: (node: TeamMemoryGraphNode) => void;
  camera?: MemoryCamera;
  saveCamera: (value: MemoryCamera) => void;
  locateMessage: (id: string, taskId?: string) => void;
}
function origin(node?: TeamMemoryGraphNode) {
  if (node?.kind === "delivery") return node.source;
  if (node?.kind === "experience" && node.source.startsWith(teamExperienceSourcePrefix))
    return node.source.slice(teamExperienceSourcePrefix.length).split("/")[0];
}

function ActiveSources({
  team,
  token,
  node,
}: Pick<Props, "team" | "token"> & { node: TeamMemoryGraphNode }) {
  const { t } = useTranslation("team");
  const { items } = useTeamRecall(team, token);
  const names = team.members
    .flatMap((member) => member.connections ?? [])
    .filter((c) =>
      items.some(
        (item) =>
          item.connectionId === c.id &&
          item.available &&
          item.enabled &&
          item.sources.some(
            (ref) => "entry:" + ref.entryId === node.id && String(ref.version) === node.version,
          ),
      ),
    );
  return names.length ? (
    <p data-testid="memory-active" className="flex items-center gap-2 text-cyan-200">
      <Radio size={14} />
      {t("memoryGraph.active", { names: names.map((c) => c.name).join(", ") })}
    </p>
  ) : null;
}
export function TeamMemorySpace({
  team,
  token,
  graph,
  selectedId,
  select,
  track,
  seek,
  before,
  locateMessage,
  camera,
  saveCamera,
}: Props) {
  const { t, i18n } = useTranslation("team");
  const { nodes, edges, roomId, environment, asOf } = graph;
  const node = nodes.find((n) => n.id === selectedId);
  const owner = team.me.role === "owner";

  const canShowRecalls =
    owner && !asOf && environment === "development" && nodes.some((n) => n.kind === "experience");
  const { report } = useChatRecall(team, token, canShowRecalls);
  const lights = recallLights(nodes, report?.uses ?? []);
  const sop = node?.kind === "experience" && node.source.startsWith(teamSopSourcePrefix);
  const receipt =
    sop &&
    !asOf &&
    team.messages.findLast(
      (m) =>
        m.authorKind === "system" &&
        m.roomId === roomId &&
        m.sopReceipt?.status === "completed" &&
        teamSopSourcePrefix + m.sopReceipt.runId === node.source,
    );
  const taskId = owner && !sop ? (origin(node) ?? (asOf ? track?.taskId : undefined)) : undefined;
  const timeline = useQuery({
    queryKey: [
      "team",
      roomId,
      team.me.id,
      "knowledge",
      "timeline",
      environment,
      taskId,
      asOf ?? "live",
    ],
    enabled: !!taskId,
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 15000,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ environment });
      if (asOf) params.set("asOf", asOf);
      const value = TeamMemoryTimeline.parse(
        await teamRequest<unknown>(
          "/memory/timeline/" + encodeURIComponent(taskId ?? "") + "?" + params,
          token,
          undefined,
          signal,
        ),
      );
      if (
        value.roomId !== roomId ||
        value.taskId !== taskId ||
        value.environment !== environment ||
        value.asOf !== asOf ||
        value.events.some((e) => asOf && e.at > asOf)
      )
        throw Error("TEAM_TIMELINE_SCOPE");
      return value;
    },
  });
  const history =
    taskId && timeline.isFetchedAfterMount && !timeline.isError ? timeline.data : undefined;
  const events = history?.events ?? [];
  const links = events.flatMap((event) => {
    const message = team.messages.find(
      (m) => m.roomId === roomId && m.id === event.messageId && m.createdAt === event.at,
    );
    return message ? [{ event, message }] : [];
  });
  const ticks = events.length
    ? events
    : nodes
        .filter((n) => n.kind !== "relation")
        .map((n) => ({ at: n.recordedAt, kind: n.kind }))
        .sort((a, b) => a.at.localeCompare(b.at));
  // Only retain scrub positions from the authorized view, never later event metadata.
  const times =
    asOf && track?.times && (!track.taskId || (history && track.taskId === taskId))
      ? track.times
      : ticks.map((tick) => tick.at);
  const pointer = useRef(false);
  const [scrub, setScrub] = useState<number>();
  const position = scrub ?? (asOf ? times.findLastIndex((time) => time <= asOf) : times.length - 1);
  const replay = (at: string) => {
    setScrub(undefined);
    seek(at, taskId, times);
  };
  const stamp = (iso: string) => formatTeamMemoryTimestamp(iso, i18n.language);
  const [drawer, setDrawer] = useState(false);
  const choose = (id?: string) => {
    setDrawer(false);
    select(id);
  };
  const log = history && (
    <div className="flux-events">
      {events.map((event, i) => (
        <button type="button" key={i} onClick={() => replay(event.at)}>
          <strong>
            {t(`memoryGraph.events.${event.kind}`)} {event.attempt && " · " + event.attempt}
            {event.checks && " · " + event.checks.passed + "/" + event.checks.total}
          </strong>
          <small>
            {event.revision?.slice(0, 7)} · {stamp(event.at)}
          </small>
        </button>
      ))}
    </div>
  );
  const frame = asOf && !node && events.at(-1);
  return (
    <div className="flux-layout" data-sources={!!links.length} data-evidence={!!node}>
      {links.length > 0 && (
        <aside className="flux-glass flux-messages">
          <h4>
            <MessagesSquare size={16} />
            {t("memoryGraph.messages")}
          </h4>
          {links.map(({ event, message }) => (
            <button
              type="button"
              data-testid="memory-origin"
              key={message.id}
              onClick={() => locateMessage(message.id, taskId)}
            >
              <strong>
                {message.authorConnectionName ??
                  team.members.find((m) => m.id === message.authorId)?.name}
                {event.attempt && " · " + event.attempt}
                <ArrowUpRight size={13} />
              </strong>
              <small>
                {t(`memoryGraph.events.${event.kind}`)} · {stamp(event.at)}
              </small>
              <span>{message.content}</span>
              {event.adopted && <em>{t("memoryGraph.adopted")}</em>}
              {event.cited && <em>{t("memoryGraph.cited")}</em>}
            </button>
          ))}
        </aside>
      )}
      <div className="flux-center">
        {nodes.length ? (
          <TeamMemoryGraphCanvas
            camera={camera}
            saveCamera={saveCamera}
            nodes={report ? nodes.map((n) => ({ ...n, recalls: lights.get(n.id) ?? 0 })) : nodes}
            edges={edges}
            selectedId={node?.id}
            onSelect={choose}
          />
        ) : frame ? (
          <div className="flux-map grid place-items-center">
            <MemoryOrbits />
            <div className="flux-event-core">
              <strong>{t(`memoryGraph.events.${frame.kind}`)}</strong>
              <small>{frame.revision?.slice(0, 7)}</small>
            </div>
            {events.slice(-5, -1).map((point, i, list) => {
              const a = (2 * Math.PI * i) / list.length - 0.65;
              return (
                <button
                  key={i}
                  type="button"
                  className="flux-planet"
                  onClick={() => replay(point.at)}
                  style={{
                    width: 40,
                    height: 40,
                    left: 50 + 33 * Math.cos(a) + "%",
                    top: 50 + 34 * Math.sin(a) + "%",
                    transform: "translate(-50%,-50%)",
                  }}
                >
                  <span>{t(`memoryGraph.events.${point.kind}`)}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flux-map atlas-empty">
            <MemoryOrbits />
            <p role="status">{t(asOf ? "memoryGraph.replay.empty" : "memoryGraph.empty")}</p>
          </div>
        )}
        {ticks.length > 0 && (
          <div className="flux-glass flux-track">
            <div className="flex items-center justify-between gap-2">
              <strong>
                <History size={14} />
                {t("memoryGraph.timeline")}
              </strong>
              <span>{stamp(times[position] ?? asOf ?? ticks.at(-1)!.at)}</span>
            </div>
            <input
              aria-label={t("memoryGraph.timeline")}
              type="range"
              min={0}
              max={times.length - 1}
              value={Math.max(0, position)}
              aria-valuetext={times[position] && stamp(times[position]!)}
              disabled={times.length === 1}
              onPointerDown={(e) => {
                pointer.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerCancel={() => {
                pointer.current = false;
                setScrub(undefined);
              }}
              onPointerUp={(e) => {
                pointer.current = false;
                const target = times[e.currentTarget.valueAsNumber];
                if (target) replay(target);
              }}
              onChange={(e) => {
                const next = e.currentTarget.valueAsNumber;
                if (pointer.current) setScrub(next);
                else if (times[next]) replay(times[next]);
              }}
            />
            <div className="flex justify-between gap-2 overflow-auto">
              {ticks.map((point, i) => (
                <button
                  type="button"
                  key={i}
                  title={stamp(point.at)}
                  onClick={() => replay(point.at)}
                >
                  {t(`memoryGraph.events.${point.kind}`)}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      {frame && (
        <aside className="flux-proof flux-glass p-4" data-testid="memory-frame">
          <h4 className="mb-3 text-lg font-semibold text-amber-200">
            {t(`memoryGraph.events.${frame.kind}`)}
          </h4>
          {log}
        </aside>
      )}
      {node && (
        <div className="flux-proof" data-open={drawer}>
          <button
            type="button"
            className="flux-action flux-toggle"
            aria-expanded={drawer}
            onClick={() => setDrawer(!drawer)}
          >
            {t("memoryGraph.evidenceTitle")}
          </button>
          <TeamMemoryEvidenceCard
            node={node}
            nodes={nodes}
            edges={edges}
            isHistorical={!!asOf}
            onSelectNode={choose}
            onReplayBeforeReview={before}
            onClose={() => choose()}
          >
            {receipt && (
              <button
                type="button"
                data-testid="sop-origin"
                className="flux-action flex items-center justify-center gap-2"
                onClick={() => locateMessage(receipt.id)}
              >
                <MessagesSquare size={15} />
                {t("automations.lessons.origin")}
              </button>
            )}
            {!sop &&
              !asOf &&
              owner &&
              environment === "development" &&
              node.kind === "experience" && <ActiveSources team={team} token={token} node={node} />}
            {!asOf && environment === "development" && node.kind === "experience" && (
              <ExperienceImpactButton
                team={team}
                jump={locateMessage}
                token={token}
                entryId={node.id.slice(6)}
                seek={seek}
              />
            )}
            {!asOf && sop && owner && environment === "development" && (
              <ChatRecallImpact
                compact
                team={team}
                token={token}
                entryId={node.id.slice(6)}
                jump={locateMessage}
              />
            )}
            {taskId && timeline.isError && <p>{t("memoryGraph.unavailable")}</p>}
            {history?.truncated && <p>{t("memoryGraph.truncated")}</p>}
            {log}
          </TeamMemoryEvidenceCard>
        </div>
      )}
    </div>
  );
}
