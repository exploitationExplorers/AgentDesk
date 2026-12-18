import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ProjectKnowledgeEntry,
  TeamAutomationsOverview,
  teamCan,
  teamRepositories,
  type TeamDetail,
} from "@agentdesk/shared";
import { z } from "zod";
import { teamRequest } from "../team-api";
import { isTeamWorkerOnline } from "../team-task-display";
import type { TeamProjectView } from "../TeamProjectTabs";

type AtlasPerspective = "biz" | "tech" | "ops";
type AtlasNodeId = "project" | "knowledge" | "sop" | "execution" | "receipts";

interface AtlasNode {
  id: AtlasNodeId;
  x: number;
  y: number;
  title: string;
  subtitle: string;
  badge: string;
  status: "verified" | "pending" | "warning";
  detail: string;
  evidence: string;
  techRef?: string;
  actionView: TeamProjectView;
  actionLabel: string;
  opsVisible: boolean;
}

const EDGES: ReadonlyArray<{ from: AtlasNodeId; to: AtlasNodeId; kind: "verified" | "pending" }> = [
  { from: "project", to: "knowledge", kind: "verified" },
  { from: "knowledge", to: "sop", kind: "verified" },
  { from: "sop", to: "execution", kind: "verified" },
  { from: "execution", to: "receipts", kind: "pending" },
];

export function TeamAtlasView({
  team,
  token,
  navigate,
}: {
  team: TeamDetail;
  token: string;
  navigate: (view: TeamProjectView) => void;
}) {
  const { t } = useTranslation("team");
  const canKnowledge = teamCan(team.room, team.me, "knowledge");
  const [perspective, setPerspective] = useState<AtlasPerspective>("biz");
  const [selectedId, setSelectedId] = useState<AtlasNodeId>("project");

  const automations = useQuery({
    queryKey: ["team", team.room.id, team.me.id, "atlas-automations"],
    queryFn: async () =>
      TeamAutomationsOverview.parse(await teamRequest<unknown>("/automations", token)),
    refetchInterval: 5000,
    retry: false,
  });

  const knowledge = useQuery({
    queryKey: ["team", team.room.id, team.me.id, "atlas-knowledge"],
    enabled: canKnowledge,
    queryFn: async () =>
      z.array(ProjectKnowledgeEntry).parse(await teamRequest<unknown>("/knowledge", token)),
    refetchInterval: 6000,
    retry: false,
  });

  const repos = teamRepositories(team.room);
  const onlineWorkers = team.members.filter(
    (member) => !member.revoked && isTeamWorkerOnline(member),
  );
  const entries = knowledge.data ?? [];
  const approvedEntries = entries.filter((entry) => entry.approvedVersion !== null);
  const pendingEntries = entries.filter(
    (entry) => entry.approvedVersion !== (entry.revisions.at(-1)?.version ?? null),
  );
  const playbooks = automations.data?.playbooks ?? [];
  const computeReady = Boolean(automations.data?.compute.plannerConfigured);

  const nodes: AtlasNode[] = [
    {
      id: "project",
      x: 34,
      y: 66,
      title: team.room.name,
      subtitle: t("atlas.nodes.projectSub", {
        count: team.members.filter((m) => !m.revoked).length,
      }),
      badge: t("atlas.status.verified"),
      status: "verified",
      detail: team.room.goal,
      evidence: t("atlas.evidence.repos", { count: repos.length }),
      techRef: repos.map((repo) => repo.repository).join(" · "),
      actionView: "members",
      actionLabel: t("page.tabs.members"),
      opsVisible: true,
    },
    {
      id: "knowledge",
      x: 266,
      y: 66,
      title: t("atlas.nodes.knowledgeTitle"),
      subtitle: t("atlas.nodes.knowledgeSub", {
        approved: approvedEntries.length,
        pending: pendingEntries.length,
      }),
      badge: t(pendingEntries.length ? "atlas.status.warning" : "atlas.status.verified"),
      status: pendingEntries.length ? "warning" : "verified",
      detail: t("atlas.nodes.knowledgeDetail"),
      evidence: canKnowledge
        ? t("atlas.evidence.knowledgeCount", { count: entries.length })
        : t("atlas.evidence.roleScoped"),
      techRef: "/team-api/v1/knowledge",
      actionView: canKnowledge ? "knowledge" : "access",
      actionLabel: t(canKnowledge ? "page.tabs.knowledge" : "page.tabs.access"),
      opsVisible: true,
    },
    {
      id: "sop",
      x: 498,
      y: 66,
      title: t("atlas.nodes.sopTitle"),
      subtitle: t("atlas.nodes.sopSub", { count: playbooks.length }),
      badge: t(computeReady ? "atlas.status.verified" : "atlas.status.pending"),
      status: computeReady ? "verified" : "pending",
      detail: t("atlas.nodes.sopDetail"),
      evidence: computeReady
        ? t("automations.computeConfigured", {
            model: automations.data?.compute.modelId ?? "server",
          })
        : t("automations.computeUnconfigured"),
      techRef: "/team-api/v1/automations",
      actionView: "automations",
      actionLabel: t("page.tabs.automations"),
      opsVisible: true,
    },
    {
      id: "execution",
      x: 150,
      y: 236,
      title: t("atlas.nodes.execTitle"),
      subtitle: t("atlas.nodes.execSub", {
        online: onlineWorkers.length,
        tasks: team.tasks.length,
      }),
      badge: t(onlineWorkers.length > 0 ? "atlas.status.verified" : "atlas.status.pending"),
      status: onlineWorkers.length > 0 ? "verified" : "pending",
      detail: t("atlas.nodes.execDetail"),
      evidence: t("command.online", { count: onlineWorkers.length }),
      techRef: "/team-api/v1/imports · /team-api/v1/operations",
      actionView: "imports",
      actionLabel: t("page.tabs.imports"),
      opsVisible: true,
    },
    {
      id: "receipts",
      x: 416,
      y: 236,
      title: t("atlas.nodes.receiptsTitle"),
      subtitle: t("atlas.nodes.receiptsSub", { count: team.messages.length }),
      badge: t("atlas.status.verified"),
      status: "verified",
      detail: t("atlas.nodes.receiptsDetail"),
      evidence: t("atlas.evidence.messages", { count: team.messages.length }),
      techRef: "/team-api/v1/messages",
      actionView: "chat",
      actionLabel: t("page.tabs.chat"),
      opsVisible: true,
    },
  ];

  const selected = nodes.find((node) => node.id === selectedId) ?? nodes[0]!;
  const colorOf = (status: AtlasNode["status"]) =>
    status === "warning" ? "#f9bf70" : status === "pending" ? "#b99dff" : "#6beed2";

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 overflow-y-auto px-6 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white">{t("atlas.title")}</h2>
          <p className="mt-1 text-xs text-[var(--soft)]">{t("atlas.subtitle")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(["biz", "tech", "ops"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              className={perspective === mode ? "btn-accent" : "btn-ghost"}
              onClick={() => setPerspective(mode)}
            >
              {t(`atlas.perspectives.${mode}`)}
            </button>
          ))}
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.4fr)_310px]">
        <div className="rounded-2xl border border-white/10 bg-[#070c16] p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="rounded-full border border-emerald-300/25 bg-emerald-300/10 px-2.5 py-0.5 text-emerald-200">
              {team.room.name} · {t(`atlas.perspectives.${perspective}`)}
            </span>
            <div className="flex flex-wrap gap-3 text-[11px] text-[var(--soft)]">
              <span>● {t("atlas.status.verified")}</span>
              <span className="text-amber-300">● {t("atlas.status.warning")}</span>
              <span className="text-violet-300">● {t("atlas.status.pending")}</span>
            </div>
          </div>
          <svg
            className="block h-[360px] w-full"
            viewBox="0 0 700 360"
            role="img"
            aria-label={t("atlas.title")}
          >
            {EDGES.map((edge) => {
              const from = nodes.find((node) => node.id === edge.from)!;
              const to = nodes.find((node) => node.id === edge.to)!;
              const x1 = from.x + 168;
              const y1 = from.y + 42;
              const x2 = to.x;
              const y2 = to.y + 42;
              const cx = (x1 + x2) / 2;
              return (
                <path
                  key={`${edge.from}-${edge.to}`}
                  d={`M${x1},${y1} C${cx},${y1} ${cx},${y2} ${x2},${y2}`}
                  fill="none"
                  stroke={edge.kind === "verified" ? "#6beed2" : "#b99dff"}
                  strokeWidth={1.7}
                  strokeDasharray={edge.kind === "pending" ? "6 6" : undefined}
                  opacity={0.78}
                />
              );
            })}
            {nodes.map((node) => {
              const active = node.id === selected.id;
              const stroke = active ? "#6beed2" : "rgba(255,255,255,0.14)";
              const accent = colorOf(node.status);
              return (
                <g
                  key={node.id}
                  transform={`translate(${node.x},${node.y})`}
                  className="cursor-pointer"
                  onClick={() => setSelectedId(node.id)}
                >
                  <rect
                    width="168"
                    height="84"
                    rx="14"
                    fill="#101829"
                    stroke={stroke}
                    strokeWidth={active ? 2 : 1}
                  />
                  <circle cx="15" cy="20" r="4" fill={accent} />
                  <text x="26" y="24" fill="#f1f6ff" fontSize="12" fontWeight="650">
                    {node.title.slice(0, 12)}
                  </text>
                  <text x="14" y="45" fill="#8ea1bd" fontSize="10.5">
                    {node.subtitle.slice(0, 22)}
                  </text>
                  <text
                    x="14"
                    y="67"
                    fill={accent}
                    fontSize="10"
                    fontFamily="ui-monospace,monospace"
                  >
                    {perspective === "tech" && node.techRef
                      ? node.techRef.slice(0, 22)
                      : node.badge}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        <div className="space-y-3 rounded-2xl border border-white/10 bg-[#0f1420]/90 p-4">
          <div className="flex items-center justify-between gap-2">
            <strong className="text-sm text-white">{selected.title}</strong>
            <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[11px] text-[var(--mint)]">
              {selected.badge}
            </span>
          </div>
          <p className="text-xs leading-relaxed text-[var(--soft)]">{selected.detail}</p>
          <div className="space-y-2 border-t border-white/10 pt-3 text-xs">
            <div className="text-[var(--soft)]">
              <strong className="text-white">{t("atlas.evidenceLabel")}</strong> {selected.evidence}
            </div>
            {perspective === "tech" && selected.techRef && (
              <div className="break-all font-mono text-[11px] text-sky-300">{selected.techRef}</div>
            )}
            {perspective === "ops" && (
              <div className="text-[11px] text-emerald-300">{t("atlas.opsHiddenHint")}</div>
            )}
          </div>
          <button
            type="button"
            className="btn-accent w-full"
            onClick={() => navigate(selected.actionView)}
          >
            {selected.actionLabel} →
          </button>
        </div>
      </div>
    </div>
  );
}
