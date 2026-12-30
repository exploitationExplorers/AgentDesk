import {
  AppError,
  BrandRankRequest,
  ErrorCode,
  TeamOrderPreviewDetail,
  type TeamOperation,
  type TeamOrderRecordCandidate,
} from "@agentdesk/shared";
import type { TeamOrderConnector } from "./team-order-connector";
import { orderDigest } from "./team-order-connector-config";
import { clean } from "./team-dispatch-board";

export function rankConflict(): never {
  throw new AppError(ErrorCode.Conflict, "TEAM_RANK_STALE");
}

function ordinal(value: string) {
  if (/^\d+$/.test(value)) return Number(value);
  const digit = (s: string) => "零一二三四五六七八九".indexOf(s);
  const [tens, units] = value.split("十");
  if (units === undefined) return digit(value);
  return (tens ? digit(tens) : 1) * 10 + (units ? digit(units) : 0);
}

export function parseRank(raw: unknown) {
  const { instruction } = BrandRankRequest.parse(raw);
  const text = instruction.normalize("NFKC");
  const match =
    /^(?:请)?(?:把|将)?\s*(.+?)\s*(?:调整|移动|移|调|排)到\s*第\s*(\d{1,4}|[一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九])\s*(?:位|名)[。!]?$/u.exec(
      text,
    ) ?? /^move\s+(.+?)\s+to\s+(?:position\s+|#)(\d{1,4})[.]?$/iu.exec(text);
  const name = match?.[1]?.trim().replace(/^[「“"](.+)[」”"]$/u, "$1");
  if (!match || !name || !clean(instruction) || /生产|正式环境|production|[\r\n]/iu.test(text))
    throw new AppError(ErrorCode.BadRequest, "TEAM_RANK_SYNTAX");
  return { instruction, name: name.toLowerCase(), position: ordinal(match[2]!) };
}

function snapshot(connector: TeamOrderConnector, records: TeamOrderRecordCandidate[]) {
  const config = connector.describe();
  if (
    !config.enabled ||
    !config.brandRank ||
    config.environment !== "test" ||
    !records.length ||
    records.some(
      (r, i) =>
        r.totalCount !== records.length ||
        r.position !== i + 1 ||
        !Number.isSafeInteger(r.orderValue) ||
        (i > 0 &&
          (config.direction === "asc"
            ? records[i - 1]!.orderValue >= r.orderValue
            : records[i - 1]!.orderValue <= r.orderValue)),
    ) ||
    new Set(records.map((r) => r.id)).size !== records.length
  )
    rankConflict();
  return orderDigest(connector.binding, JSON.stringify(records));
}

export async function previewBrandRank(connector: TeamOrderConnector, raw: unknown) {
  const { instruction, name, position } = parseRank(raw);
  const config = connector.describe();
  if (!config.brandRank || !config.enabled || config.environment !== "test")
    throw new AppError(ErrorCode.Forbidden, "TEAM_RANK_DISABLED");
  const records = await connector.readCatalog();
  const pin = snapshot(connector, records);
  const matches = records.filter((r) => r.name.normalize("NFKC").trim().toLowerCase() === name);
  if (matches.length !== 1) throw new AppError(ErrorCode.BadRequest, "TEAM_RANK_NAME");
  const plan = planRankMove(connector, records, matches[0]!, position);
  return TeamOrderPreviewDetail.parse({
    ...plan,
    rank: { instruction, position, snapshot: pin },
  });
}

export function planRankMove(
  connector: TeamOrderConnector,
  records: TeamOrderRecordCandidate[],
  target: TeamOrderRecordCandidate,
  position: number,
) {
  const config = connector.describe();
  const anchor = records[position - 1];
  if (!anchor || target.position === position)
    throw new AppError(ErrorCode.BadRequest, "TEAM_RANK_POSITION");
  const plan = connector.plan(records, {
    environment: "test",
    targetId: target.id,
    anchorId: anchor.id,
    placement: target.position > position ? "before" : "after",
  });
  if (
    plan.kind !== "ready" ||
    plan.preview.afterPosition !== position ||
    !Number.isSafeInteger(plan.preview.afterValue) ||
    ((config.nativeRank || config.rankTrial) && plan.preview.afterValue > 2147483647)
  )
    throw new AppError(ErrorCode.Conflict, "TEAM_RANK_BLOCKED");
  return plan.preview;
}

export function restoreRank(
  connector: TeamOrderConnector,
  records: TeamOrderRecordCandidate[],
  order: TeamOrderPreviewDetail,
) {
  if (!order.rank) return;
  const pin = snapshot(connector, records);
  const others = records.filter((r) => r.id !== order.target.id);
  if (
    others.some((r) => r.orderValue === order.beforeValue) ||
    others.filter((r) =>
      order.direction === "asc"
        ? r.orderValue < order.beforeValue
        : r.orderValue > order.beforeValue,
    ).length +
      1 !==
      order.beforePosition
  )
    rankConflict();
  return { ...order.rank, position: order.beforePosition, snapshot: pin };
}

export async function checkRank(connector: TeamOrderConnector, operation: TeamOperation) {
  const order = operation.preview.order;
  if (!order?.rank) return;
  if (!connector.describe().brandRank || connector.binding !== order.binding) rankConflict();
  const records = await connector.readCatalog();
  if (snapshot(connector, records) !== order.rank.snapshot) rankConflict();
}
