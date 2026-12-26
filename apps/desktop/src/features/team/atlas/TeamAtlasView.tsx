import { useState, useRef } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Network, X, Plus, Search, BookOpen, RefreshCw } from "lucide-react";
import {
  TeamAtlas,
  AtlasReceipt,
  AtlasEnvironment,
  teamCan,
  type TeamDetail,
  type AtlasDecision,
  type AtlasImport,
  type AtlasNode,
} from "@agentdesk/shared";
import { teamRequest, TeamHttpError } from "../team-api";
import type { TeamProjectView } from "../TeamProjectTabs";
import { AtlasOrbit } from "./AtlasOrbit";
import { AtlasImportDialog } from "./AtlasImportDialog";
import { AtlasEvidence } from "./AtlasEvidence";
import "./business-atlas.css";

type Props = { team: TeamDetail; token: string; navigate: (view: TeamProjectView) => void };
export function TeamAtlasView(props: Props) {
  const { room, me } = props.team;
  return (
    <AtlasWorkspace
      key={[room.id, me.id, room.access?.revision, me.businessRole].join(":")}
      {...props}
    />
  );
}
function AtlasWorkspace({ team, token, navigate }: Props) {
  const { t } = useTranslation("team");
  const [expanded, expand] = useState(false);
  const sheet = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<"biz" | "tech" | "ops">("biz");
  const [environment, scope] = useState<AtlasEnvironment>("test");
  const [topicId, focus] = useState("");
  const [selected, highlight] = useState("");
  const [sourceId, select] = useState("");
  const [search, filter] = useState("");
  const [adding, open] = useState(false);
  const [notice, notify] = useState("");
  const allowed = teamCan(team.room, team.me, "knowledge");
  const graph = useQuery({
    queryKey: [
      "team",
      team.room.id,
      team.me.id,
      "atlas",
      team.room.access?.revision,
      team.me.businessRole,
      environment,
    ],
    enabled: allowed,
    refetchInterval: 3500,
    retry: false,
    refetchOnMount: "always",
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const result = TeamAtlas.parse(
        await teamRequest<unknown>(
          "/knowledge/atlas?environment=" + environment,
          token,
          undefined,
          AbortSignal.any([signal, AbortSignal.timeout(12000)]),
        ),
      );
      if (result.roomId !== team.room.id || result.environment !== environment)
        throw Error("TEAM_ATLAS_SCOPE");
      return result;
    },
  });
  const data = allowed && !graph.error ? graph.data : undefined;
  const mutation = useMutation({
    mutationFn: async (input: AtlasImport | AtlasDecision) =>
      AtlasReceipt.parse(
        await teamRequest<unknown>(
          "/knowledge/atlas/" + ("action" in input ? "review" : "import"),
          token,
          input,
          AbortSignal.timeout(20000),
        ),
      ),
    onSuccess: async (receipt, input) => {
      const fresh = await graph.refetch();
      open(false);
      notify(receipt.changed ? t("graph.saved") : t("graph.same"));
      const match = fresh.data?.sources.find((s) => s.id === receipt.id);
      if (!match) return;
      if ("content" in input) {
        highlight("");
        filter("");
        setMode(match.format === "markdown" ? "biz" : "tech");
      }
      select("action" in input && input.action !== "approve" ? "" : match.id);
      focus(fresh.data?.nodes.find((n) => n.kind === "topic" && n.label === match.topic)?.id ?? "");
    },
    onError: () => void graph.refetch(),
  });
  const error = mutation.error;
  const issue = !error
    ? ""
    : error instanceof TeamHttpError && error.serverMessage === "TEAM_ATLAS_CONFLICT"
      ? t("graph.blocked")
      : error instanceof TeamHttpError && error.status === 409
        ? t("graph.stale")
        : t("graph.invalid");
  const reset = () => {
    highlight("");
    select("");
    notify("");
    filter("");
    mutation.reset();
  };
  const sources = (data?.sources ?? []).filter((s) => mode === "tech" || s.format === "markdown");
  const visible = new Set(sources.map((s) => s.id));
  const nodes = (data?.nodes ?? []).filter((n) =>
    n.references.some((r) => visible.has(r.sourceId)),
  );
  const topics = nodes.filter((n) => n.kind === "topic");
  const topic = topics.find((n) => n.id === topicId) ?? topics[0];
  const targets = new Set(data?.edges.filter((e) => e.from === topic?.id).map((e) => e.to));
  const activeSources = sources.filter((s) => s.topic === topic?.label);
  const matches = (n: AtlasNode) => n.label.toLowerCase().includes(search.toLowerCase().trim());
  const related = nodes.filter(
    (n) =>
      targets.has(n.id) &&
      matches(n) &&
      n.references.some((r) => activeSources.some((s) => s.id === r.sourceId)),
  );
  const selectedNode = related.find((n) => n.id === selected) ?? topic;
  const currentSource = sources.find((s) => s.id === sourceId);
  const archive = currentSource && !topics.some((n) => n.label === currentSource.topic);
  const allSources = [...activeSources, ...sources.filter((s) => !activeSources.includes(s))];
  const choose = (n: AtlasNode) => {
    highlight(n.id);
    if (matchMedia("(max-width:970px)").matches) {
      expand(true);
      sheet.current?.showModal();
    }
    select("");
    notify("");
    mutation.reset();
  };
  const pickSource = (id: string) => {
    const source = sources.find((s) => s.id === id);
    if (!source) return;
    const target = topics.find((n) => n.label === source.topic);
    if (!selectedNode?.references.some((r) => r.sourceId === id)) highlight("");
    focus(target?.id ?? "");
    select(id);
    notify("");
    mutation.reset();
  };
  const evidence =
    data && sources.length > 0 ? (
      <AtlasEvidence
        key={[
          environment,
          mode,
          selectedNode?.id,
          sourceId,
          allSources.map((s) => s.id + s.revision).join("-"),
        ].join(":")}
        sources={allSources}
        node={archive ? undefined : selectedNode}
        selected={sourceId}
        select={pickSource}
        environment={environment}
        manage={data.canReview}
        busy={mutation.isPending}
        decide={mutation.mutate}
      />
    ) : null;
  return (
    <section className="ba">
      <header className="ba-head">
        <div>
          <h1>
            <Network size={21} />
            {t("atlas.title")}
          </h1>
          <p>
            {team.room.name} · {t("graph.stats", { nodes: nodes.length, sources: sources.length })}
          </p>
        </div>
        <div className="ba-buttons">
          {data?.canReadTechnical && (
            <select
              aria-label={t("graph.environment")}
              value={environment}
              disabled={mutation.isPending}
              onChange={(e) => {
                reset();
                scope(AtlasEnvironment.parse(e.target.value));
              }}
            >
              <option value="test">{t("graph.test")}</option>
              <option value="development">{t("graph.development")}</option>
            </select>
          )}
          {allowed && (
            <button onClick={() => navigate("knowledge")}>
              <BookOpen size={15} />
              {t("page.tabs.knowledge")}
            </button>
          )}
          {data?.canReview && (
            <button
              className="ba-primary"
              disabled={mutation.isPending}
              onClick={() => {
                mutation.reset();
                open(true);
              }}
            >
              <Plus size={15} />
              {t("graph.add")}
            </button>
          )}
        </div>
      </header>
      <div className="ba-toolbar">
        <div className="ba-tabs">
          {(["biz", "tech", "ops"] as const).map(
            (k) =>
              (k !== "tech" || data?.canReadTechnical) && (
                <button
                  key={k}
                  aria-pressed={mode === k}
                  disabled={mutation.isPending}
                  onClick={() => {
                    reset();
                    setMode(k);
                  }}
                >
                  {t(`atlas.perspectives.${k}`)}
                </button>
              ),
          )}
        </div>
        <label>
          <Search size={15} />
          <input
            type="search"
            aria-label={t("graph.find")}
            placeholder={t("graph.find")}
            value={search}
            onChange={(e) => {
              filter(e.target.value);
              select("");
              highlight("");
            }}
          />
        </label>
      </div>
      {mode === "ops" && <small>{t("atlas.opsHiddenHint")}</small>}
      {!adding && (issue || notice) && (
        <p className="ba-notice" role="status">
          {issue || notice}
        </p>
      )}
      {!data ? (
        <div className="ba-empty">
          {!allowed ? (
            t("graph.denied")
          ) : graph.error ? (
            <button onClick={() => void graph.refetch()}>
              <RefreshCw size={16} />
              {t("graph.retry")}
            </button>
          ) : (
            t("graph.loading")
          )}
        </div>
      ) : (
        <div className="ba-layout">
          <div className="ba-map">
            <nav>
              {topics.map((n) => (
                <button
                  key={n.id}
                  aria-pressed={n === topic}
                  onClick={() => {
                    focus(n.id);
                    reset();
                  }}
                >
                  {n.label}
                </button>
              ))}
            </nav>
            {topic && (!search || related.length) ? (
              <AtlasOrbit
                key={topic.id + mode + search}
                topic={topic}
                nodes={related}
                sources={activeSources}
                selected={selectedNode?.id ?? ""}
                choose={choose}
              />
            ) : (
              <div className="ba-empty">
                <Network size={40} />
                {search ? t("graph.noMatch") : t("graph.empty")}
              </div>
            )}
            <div className="ba-legend">
              <span>{t("graph.approved")}</span>
              <span>{t("graph.pending")}</span>
              <span>{t("graph.changed")}</span>
            </div>
          </div>
          {!expanded && evidence}
          {
            <dialog
              className="ba-sheet"
              aria-label={t("graph.evidence")}
              ref={sheet}
              onClose={() => expand(false)}
            >
              <button
                className="ba-close"
                aria-label={t("page.close")}
                onClick={() => sheet.current?.close()}
              >
                <X size={18} />
              </button>
              {expanded && (evidence || t("graph.empty"))}
            </dialog>
          }
        </div>
      )}
      {adding && data?.canReview && (
        <AtlasImportDialog
          data={data}
          busy={mutation.isPending}
          error={issue}
          close={() => {
            open(false);
            mutation.reset();
          }}
          save={mutation.mutate}
        />
      )}
    </section>
  );
}
