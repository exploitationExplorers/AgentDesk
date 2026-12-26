import { AppError, ErrorCode, type TeamOrderRecordCandidate } from "@agentdesk/shared";
import type { z } from "zod";
import { MAX_CATALOG_PAGES, type CatalogPageResponse } from "./team-order-connector-config";

export async function readOrderCatalog(
  pageSize: number,
  strict: boolean,
  readPage: (path: string) => Promise<z.infer<typeof CatalogPageResponse> | undefined>,
) {
  const collected: TeamOrderRecordCandidate[] = [];
  const seenIds = new Set<string>();
  let totalCount = 0;
  for (let page = 1; page <= MAX_CATALOG_PAGES; page++) {
    const query = new URLSearchParams({
      page: String(page),
      pageSize: String(pageSize),
    });
    const response = await readPage(`records?${query}`);
    if (!response) break;
    if (
      strict &&
      (response.page !== page ||
        (page > 1 && totalCount !== response.total) ||
        new Set(response.items.map((item) => item.id)).size !== response.items.length ||
        response.items.some((i) => seenIds.has(i.id)) ||
        collected.length + response.items.length > response.total)
    )
      throw new AppError(ErrorCode.Conflict, "TEAM_RANK_STALE");
    totalCount = Math.max(totalCount, response.total);
    for (const item of response.items) {
      if (seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      collected.push({
        id: item.id,
        name: item.name,
        orderValue: item.orderValue,
        position: collected.length + 1,
        totalCount: Math.max(totalCount, collected.length + 1),
        page: response.page,
        revision: item.revision,
      });
    }
    if (response.items.length === 0 || collected.length >= response.total) break;
  }
  if (strict && totalCount !== collected.length)
    throw new AppError(ErrorCode.Conflict, "TEAM_RANK_STALE");
  const finalTotal = Math.max(totalCount, collected.length);
  return collected.map((record, index) => ({
    ...record,
    position: index + 1,
    totalCount: finalTotal,
  }));
}
