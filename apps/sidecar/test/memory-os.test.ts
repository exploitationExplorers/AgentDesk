import { afterEach, describe, expect, it } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { MemoryOsService } from "../src/services/memory-os";

const cleanup: Array<() => void> = [];
afterEach(() => {
  cleanup.splice(0).forEach((close) => close());
});

const syntheticSecret = ["sk", "memorymask9876543210abcdef1234"].join("-");

describe("AgentDesk Memory OS 2.0 (18-layer capabilities across 6 unified engines)", () => {
  it("isolates personal vs team scopes, masks secrets, promotes tacit habits, and links N-ary hyperedges", async () => {
    const db = openDatabase(":memory:");
    cleanup.push(() => db.close());
    const memoryOs = new MemoryOsService(db.raw);

    // 1. Secret masking on episode capture (01 星尘)
    const ep = memoryOs.recordEpisode({
      scope: "personal",
      namespace: "default",
      sourceAgent: "codex",
      content: `决定采用双轨超图架构，请勿记录密钥 ${syntheticSecret} 或邮箱 user@example.test`,
    });
    expect(ep.content).not.toContain(syntheticSecret);
    expect(ep.content).not.toContain("user@example.test");

    // 2. Tacit habit auto-promotion after 2nd reinforcement (11 默契)
    const first = await memoryOs.upsertNode({
      scope: "personal",
      namespace: "default",
      kind: "preference",
      title: "代码提交风格",
      content: "使用英文 Conventional Commits 并先跑完门禁",
      sourceEpisodeId: ep.id,
    });
    expect(first.promotedToHabit).toBe(false);
    expect(first.node.kind).toBe("preference");

    const second = await memoryOs.upsertNode({
      scope: "personal",
      namespace: "default",
      kind: "preference",
      title: "代码提交风格",
      content: "使用英文 Conventional Commits 并先跑完门禁",
    });
    expect(second.promotedToHabit).toBe(true);
    expect(second.node.kind).toBe("habit");

    // 3. Secret trigger + decision node + N-ary hyperedge (12 暗号 + 14 小雪星座)
    const triggerNode = await memoryOs.upsertNode({
      scope: "personal",
      namespace: "default",
      kind: "trigger",
      title: "发布前检查清单",
      content: "核对多仓 SHA、数据库备份与只写 AI Key 脱敏",
      triggerPhrase: "#发布前检查",
      pinned: true,
    });
    const decisionNode = await memoryOs.upsertNode({
      scope: "personal",
      namespace: "default",
      kind: "decision",
      title: "防双写提交栅栏",
      content: "导入任务必须携带 Epoch 与 Idempotency-Key 防止断网重放",
    });
    const edge = memoryOs.createHyperedge({
      scope: "personal",
      namespace: "default",
      relation: "release_guardrail",
      summary: "发布前检查关联代码提交风格与防双写提交栅栏",
      memberNodeIds: [second.node.id, triggerNode.node.id, decisionNode.node.id],
    });
    expect(edge.memberNodeIds).toHaveLength(3);

    // 4. PaperPlane lossless handoff (15 纸飞机)
    memoryOs.createPaperPlane({
      scope: "personal",
      namespace: "default",
      sourceAgent: "claude-code",
      goal: "完成 Memory OS 2.0 引擎落地",
      activeDecisions: ["使用 SQLite 内嵌向量与超图"],
      openLoops: ["验证夜间梦境整理与 3 天前瞻预测"],
      nextSteps: ["补齐 Chrome 端到端测试"],
    });

    // 5. Strict isolation: team_project scope sees 0 personal nodes.
    const teamSnap = memoryOs.snapshot("team_project", "room-alpha");
    expect(teamSnap.stats.activeNodes).toBe(0);

    // 6. Librarian recall via secret trigger expands 2-hop hyperedge & logs citation (09/12/16/17)
    const recalled = await memoryOs.recall({
      scope: "personal",
      namespace: "default",
      query: "请执行 #发布前检查 看看需要注意什么",
      useLibrarianModel: false,
    });
    expect(recalled.matchedTriggers.some((n) => n.id === triggerNode.node.id)).toBe(true);
    expect(recalled.tacitHabits.some((n) => n.id === second.node.id)).toBe(true);
    expect(recalled.recalledNodes.some((n) => n.id === decisionNode.node.id)).toBe(true);
    expect(recalled.latestHandoff?.openLoops).toContain("验证夜间梦境整理与 3 天前瞻预测");
    expect(recalled.citationId).toBeTruthy();
    expect(recalled.promptCachePrefixHash).toHaveLength(16);
  });

  it("runs Dream consolidation, 5-level Mipmap, Ebbinghaus decay, undated handoff, idle skip, ADR revert & MCP", async () => {
    const db = openDatabase(":memory:");
    cleanup.push(() => db.close());
    const memoryOs = new MemoryOsService(db.raw);

    // Seed an episode + an unpinned stale node + a pinned node + a PaperPlane with open loops.
    memoryOs.recordEpisode({
      scope: "personal",
      namespace: "default",
      sourceAgent: "antigravity",
      content: "重要里程碑：确定推出 Memory OS 2.0 星云记忆系统架构",
    });
    const stale = await memoryOs.upsertNode({
      scope: "personal",
      namespace: "default",
      kind: "entity",
      title: "临时测试节点",
      content: "一个很久没有被召回的低价值临时信息",
      pinned: false,
    });
    const pinned = await memoryOs.upsertNode({
      scope: "personal",
      namespace: "default",
      kind: "preference",
      title: "核心架构原则",
      content: "严禁把任何私密凭据送给模型或写入记忆库",
      pinned: true,
    });
    // Backdate last_recalled_at by 120 days to trigger Ebbinghaus archival on the unpinned node only.
    const oldDate = new Date(Date.now() - 120 * 86_400_000).toISOString();
    db.raw
      .prepare("UPDATE memory_os_nodes SET last_recalled_at = ? WHERE id IN (?, ?)")
      .run(oldDate, stale.node.id, pinned.node.id);

    memoryOs.createPaperPlane({
      scope: "personal",
      namespace: "default",
      goal: "上线前演练",
      openLoops: ["核对云服务器备份脚本与告警通知"],
    });

    // 1. Run Dream cycle -> updates 5-level Mipmap, extracts milestone, decays/archives stale node, records an ADR.
    const dream = await memoryOs.runDream({ scope: "personal", namespace: "default" });
    expect(dream.zeroTokenSkipped).toBe(false);
    expect(dream.pyramidNodesUpdated).toBeGreaterThanOrEqual(5);
    expect(dream.milestonesExtracted).toBeGreaterThanOrEqual(1);
    expect(dream.archivedCount).toBe(1);
    // An undated open loop is not evidence of a deadline.
    expect(dream.forecastsGenerated).toBe(0);
    expect(dream.nextAlarmAt).toBeTruthy();
    expect(dream.adrId).toBeTruthy();

    // 2. Verify pinned node survived Ebbinghaus decay while unpinned stale node was archived.
    const snap = memoryOs.snapshot("personal", "default");
    expect(snap.nodes.find((n) => n.id === pinned.node.id)?.status).toBe("active");
    expect(snap.nodes.find((n) => n.id === stale.node.id)?.status).toBe("archived");
    expect(new Set(snap.pyramid.map((p) => p.level))).toEqual(
      new Set(["day", "week", "month", "quarter", "year"]),
    );

    // 3. Second immediate Dream run hits the 0-Token change detector and skips cleanly.
    const skipped = await memoryOs.runDream({ scope: "personal", namespace: "default" });
    expect(skipped.zeroTokenSkipped).toBe(true);

    // 4. Revert ADR audit record cleanly.
    const reverted = memoryOs.revertAdr(dream.adrId!);
    expect(reverted.status).toBe("reverted");
    expect(reverted.revertedAt).toBeTruthy();

    // 5. Cross-Agent MCP tool bridge works identically.
    const mcpBrief = await memoryOs.invokeMcpTool("memory_recall_brief", {
      scope: "personal",
      namespace: "default",
      query: "核心架构原则",
      useLibrarianModel: false,
    });
    expect((mcpBrief as { brief: string }).brief).toContain("核心架构原则");
  });
});
