import type Database from "better-sqlite3";
import type { completeTextResult, ModelResolver } from "@agentdesk/agent-core";
import {
  AppError,
  ErrorCode,
  MemoryNebulaSnapshot,
  MemoryOsScope,
  type MemoryAdr,
  type MemoryBriefResult,
  type MemoryDreamReport,
  type MemoryEpisode,
  type MemoryGraphNode,
  type MemoryHyperedge,
  type MemoryPaperPlane,
} from "@agentdesk/shared";
import { requireMemory, currentMemory } from "./memory-os-policy";
import { MemoryAnalysisService } from "./memory-os-analysis";
import { currentPyramid } from "./memory-os-pyramid";
import { MemoryDocuments } from "./memory-os-documents";
import { MemoryReviews } from "./memory-os-reviews";
import { readGraphSlice } from "./memory-os-timeline";
import { undoConsolidation } from "./memory-os-undo";
import { MemoryOsDreamEngine } from "./memory-os-dream";
import { MemoryOsLibrarian } from "./memory-os-librarian";
import { MemoryOsLifecycleStore } from "./memory-os-lifecycle-store";
import { MemoryOsStore } from "./memory-os-store";
import type { EmbeddingConfig } from "./memory-os-vectors";

/**
 * Unified facade for AgentDesk Memory OS 2.0 (Personal + Team Project dual-track).
 */
export class MemoryOsService {
  readonly analysis: MemoryAnalysisService;
  readonly documents: MemoryDocuments;
  readonly reviews: MemoryReviews;
  readonly store: MemoryOsStore;
  readonly lifecycle: MemoryOsLifecycleStore;
  readonly librarian: MemoryOsLibrarian;
  readonly dream: MemoryOsDreamEngine;

  constructor(
    raw: Database.Database,
    models?: ModelResolver,
    options: { embedding?: EmbeddingConfig; complete?: typeof completeTextResult } = {},
  ) {
    this.store = new MemoryOsStore(raw);
    this.analysis = new MemoryAnalysisService(this.store, models, options.complete);
    this.documents = new MemoryDocuments(this.store);
    this.reviews = new MemoryReviews(this.store);
    this.lifecycle = new MemoryOsLifecycleStore(raw);
    this.librarian = new MemoryOsLibrarian(this.store, this.lifecycle, models, options);
    this.dream = new MemoryOsDreamEngine(this.store, this.lifecycle);
  }

  recordEpisode(input: unknown): MemoryEpisode {
    return this.store.recordEpisode(input);
  }

  async upsertNode(input: unknown): Promise<{ node: MemoryGraphNode; promotedToHabit: boolean }> {
    return this.store.upsertNode(input);
  }

  patchNode(
    id: string,
    patch: { pinned?: boolean; status?: MemoryGraphNode["status"]; content?: string },
  ): MemoryGraphNode {
    return this.store.patchNode(id, patch);
  }

  createHyperedge(input: unknown): MemoryHyperedge {
    requireMemory(this.store.raw);
    return this.store.createHyperedge(input);
  }

  createPaperPlane(input: unknown): MemoryPaperPlane {
    requireMemory(this.store.raw);
    return this.lifecycle.createPaperPlane(input);
  }

  recall(input: unknown, signal?: AbortSignal): Promise<MemoryBriefResult> {
    return this.librarian.recall(input, signal);
  }

  async runDream(input: unknown): Promise<MemoryDreamReport> {
    return this.dream.run(input);
  }

  revertAdr(id: string): MemoryAdr {
    const raw = this.store.raw;
    return raw
      .transaction(() => {
        requireMemory(raw);
        undoConsolidation(raw, id);
        return this.lifecycle.revertAdr(id);
      })
      .immediate();
  }

  graph(query: unknown) {
    return readGraphSlice(this.store, query);
  }

  snapshot(rawScope: unknown = "personal", namespace = "default"): MemoryNebulaSnapshot {
    const scope = MemoryOsScope.parse(rawScope);
    const ns = namespace.trim() || "default";
    const episodes = this.store.listEpisodes(scope, ns, 40);
    const allNodes = this.store.listNodes(scope, ns, true);
    const now = Date.now();
    const activeNodes = allNodes.filter((node) => currentMemory(node, now));
    const pyramid = currentPyramid(this.lifecycle, scope, ns, activeNodes);
    const archivedNodes = allNodes.filter((n) => n.status === "archived");
    const hyperedges = this.store.listHyperedges(scope, ns, now, activeNodes);
    const handoffs = this.lifecycle.listPaperPlanes(scope, ns, 10);
    const citations = this.lifecycle.listCitations(scope, ns, 20);
    const alarms = this.lifecycle.listAlarms(scope, ns);
    const adrs = this.lifecycle.listAdrs(scope, ns);

    return MemoryNebulaSnapshot.parse({
      scope,
      namespace: ns,
      reviewItems: this.reviews.list(scope, ns, allNodes, now),
      episodes,
      pyramid,
      nodes: allNodes,
      hyperedges,
      handoffs,
      citations,
      alarms,
      adrs,
      stats: {
        episodeCount:
          this.store.raw
            .prepare<[string, string], { total: number }>(
              "SELECT count(*) AS total FROM memory_os_episodes WHERE scope=? AND namespace=?",
            )
            .get(scope, ns)?.total ?? 0,
        activeNodes: activeNodes.length,
        tacitHabits: activeNodes.filter((n) => n.kind === "habit" || n.pinned).length,
        hyperedgeCount: hyperedges.length,
        archivedNodes: archivedNodes.length,
      },
    });
  }

  /**
   * Unified MCP tool dispatch so Codex, Claude Code, Cursor, and Antigravity can share
   * the same long-term memory engine through standard tool calls.
   */
  async invokeMcpTool(toolName: string, args: unknown, signal?: AbortSignal): Promise<unknown> {
    switch (toolName) {
      case "memory_record_episode":
        return this.recordEpisode(args);
      case "memory_anchor_node":
        return this.upsertNode(args);
      case "memory_link_hyperedge":
        return this.createHyperedge(args);
      case "memory_paperplane_handoff":
        return this.createPaperPlane(args);
      case "memory_recall_brief":
        return this.recall(args, signal);
      case "memory_dream_consolidate":
        return this.runDream(args);
      default:
        throw new AppError(ErrorCode.BadRequest, `UNKNOWN_MEMORY_MCP_TOOL:${toolName}`);
    }
  }
}
