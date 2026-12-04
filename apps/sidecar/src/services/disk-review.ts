import { z } from "zod";
import { completeStructured, type ModelResolver } from "@agentdesk/agent-core";
import { AppError, DiskTier, ErrorCode } from "@agentdesk/shared";
import type { StoredDiskScan } from "./disk-scan";

const ReviewSchema = z.object({
  summary: z.string().min(1).max(200),
  items: z
    .array(
      z.object({
        id: z.string(),
        tier: DiskTier,
        title: z.string().min(1).max(200),
        reason: z.string().min(1).max(200),
      }),
    )
    .max(80),
});

export async function requestDiskReview(
  providers: ModelResolver,
  scan: StoredDiskScan,
): Promise<z.infer<typeof ReviewSchema>> {
  const models = await providers.resolve("orchestrator");
  if (models.length === 0) {
    throw new AppError(ErrorCode.ProviderUnavailable, "没有可用的模型，仍使用规则判断");
  }
  const ranked = [...scan.items].sort((a, b) => b.bytes - a.bytes).slice(0, 40);
  const payload = ranked.map((item) => ({
    id: item.id,
    title: item.title,
    bytes: item.bytes,
    daysSinceUsed: item.daysSinceUsed,
    tier: item.tier,
    category: item.category,
    regenerable: item.regenerable,
    protected: item.protected,
    hasGit: item.hasGit,
    reason: item.reason,
  }));
  try {
    return await completeStructured({
      models,
      schema: ReviewSchema,
      maxTokens: 2500,
      systemPrompt: `你是磁盘清理顾问。根据扫描结果给每一项写给普通用户看的名称和一句话说明，并确认档位。
档位只能是 primary（可自动重建的缓存）、optional（要用户决定）、keep（不清理）。
硬规则：protected 或 hasGit 必须是 keep；category 为 user 的最高只能是 optional；regenerable 为 false 的不能是 primary；不能把档位改得比当前 tier 更激进。
拿不准就保持原档位。title 不超过 16 个字，reason 不超过 40 个字。summary 不超过 60 个字，说明大约能释放多少、最大头是什么。
只输出 JSON。`,
      prompt: JSON.stringify({
        volume: scan.status,
        usage: scan.usage
          .slice(0, 20)
          .map(({ title, bytes, truncated }) => ({ title, bytes, truncated })),
        items: payload,
        partial: scan.partial,
      }),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "模型复核失败";
    throw new AppError(ErrorCode.ProviderUnavailable, message);
  }
}
