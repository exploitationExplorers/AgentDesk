import type {
  TeamOperationEnvironment,
  TeamOrderDirection,
  TeamOrderPlacement,
  TeamOrderPlanResult,
  TeamOrderRecordCandidate,
} from "@agentdesk/shared";

export interface CatalogOrderContext {
  environment: TeamOperationEnvironment;
  connectorName: string;
  binding: string;
  direction: TeamOrderDirection;
  orderField: string;
  minOrderValue: number;
  submitsFullRecord: boolean;
  allowedRecordIds?: readonly string[];
}

export interface OrderLookupQuery {
  targetId?: string;
  targetQuery?: string;
  anchorId?: string;
  anchorQuery?: string;
  placement: TeamOrderPlacement;
}

const normalize = (value: string) => value.normalize("NFKC").trim().toLowerCase();

function matchCandidates(
  records: readonly TeamOrderRecordCandidate[],
  id: string | undefined,
  query: string | undefined,
): TeamOrderRecordCandidate[] {
  if (id) {
    const exact = records.find((record) => record.id === id);
    return exact ? [exact] : [];
  }
  if (!query) return [];
  const needle = normalize(query);
  const exactNameMatches = records.filter((record) => normalize(record.name) === needle);
  if (exactNameMatches.length > 0) return exactNameMatches;
  return records.filter((record) => normalize(record.name).includes(needle)).slice(0, 20);
}

function computeGapValue(
  direction: TeamOrderDirection,
  placement: TeamOrderPlacement,
  anchorVal: number,
  neighborVal: number | undefined,
  minOrderValue: number,
): number | undefined {
  // For "before" in asc (or "after" in desc), the new value must be strictly smaller than anchorVal.
  const needsSmaller =
    (direction === "asc" && placement === "before") ||
    (direction === "desc" && placement === "after");

  if (needsSmaller) {
    if (neighborVal === undefined) {
      const candidate = anchorVal - 1;
      return candidate >= minOrderValue ? candidate : undefined;
    }
    if (anchorVal - neighborVal <= 1) return undefined;
    return Math.floor((neighborVal + anchorVal) / 2);
  }

  // Otherwise, the new value must be strictly larger than anchorVal.
  if (neighborVal === undefined) return anchorVal + 1;
  if (neighborVal - anchorVal <= 1) return undefined;
  return Math.floor((anchorVal + neighborVal) / 2);
}

export function planSingleRecordOrder(
  records: readonly TeamOrderRecordCandidate[],
  query: OrderLookupQuery,
  context: CatalogOrderContext,
): TeamOrderPlanResult {
  const targetMatches = matchCandidates(records, query.targetId, query.targetQuery);
  if (targetMatches.length === 0) {
    return {
      kind: "not_found",
      environment: context.environment,
      connectorName: context.connectorName,
      missingRole: "target",
      query: query.targetId ?? query.targetQuery ?? "",
    };
  }
  const anchorMatches = matchCandidates(records, query.anchorId, query.anchorQuery);
  if (anchorMatches.length === 0) {
    return {
      kind: "not_found",
      environment: context.environment,
      connectorName: context.connectorName,
      missingRole: "anchor",
      query: query.anchorId ?? query.anchorQuery ?? "",
    };
  }
  if (targetMatches.length > 1 || anchorMatches.length > 1) {
    return {
      kind: "ambiguous",
      environment: context.environment,
      connectorName: context.connectorName,
      targetCandidates: targetMatches,
      anchorCandidates: anchorMatches,
    };
  }

  const target = targetMatches[0]!;
  const anchor = anchorMatches[0]!;
  if (target.id === anchor.id) {
    return {
      kind: "blocked",
      environment: context.environment,
      connectorName: context.connectorName,
      direction: context.direction,
      reasonCode: "same_record",
      target,
      anchor,
      detail: "目标记录与参照记录相同，无需调整顺序。",
    };
  }

  if (context.allowedRecordIds && !context.allowedRecordIds.includes(target.id)) {
    return {
      kind: "blocked",
      environment: context.environment,
      connectorName: context.connectorName,
      direction: context.direction,
      reasonCode: "out_of_scope",
      target,
      anchor,
      detail: "目标记录不在当前环境允许操作的范围内。",
    };
  }

  const targetIndex = records.findIndex((record) => record.id === target.id);
  const anchorIndex = records.findIndex((record) => record.id === anchor.id);
  const satisfied =
    query.placement === "before" ? targetIndex < anchorIndex : targetIndex > anchorIndex;
  if (satisfied) {
    return {
      kind: "already_satisfied",
      environment: context.environment,
      connectorName: context.connectorName,
      direction: context.direction,
      placement: query.placement,
      target,
      anchor,
    };
  }

  const remaining = records.filter((record) => record.id !== target.id);
  const anchorSlot = remaining.findIndex((record) => record.id === anchor.id);
  const neighbor =
    query.placement === "before"
      ? anchorSlot > 0
        ? remaining[anchorSlot - 1]
        : undefined
      : remaining[anchorSlot + 1];

  const afterValue = computeGapValue(
    context.direction,
    query.placement,
    anchor.orderValue,
    neighbor?.orderValue,
    context.minOrderValue,
  );
  if (afterValue === undefined) {
    const tieNote =
      neighbor && neighbor.orderValue === anchor.orderValue
        ? `相邻记录「${neighbor.name}」与参照记录「${anchor.name}」排序值相同（均为 ${anchor.orderValue}），无可用整数间隔。`
        : `参照记录「${anchor.name}」（${anchor.orderValue}）相邻区间没有可用整数间隔。`;
    return {
      kind: "blocked",
      environment: context.environment,
      connectorName: context.connectorName,
      direction: context.direction,
      reasonCode: "no_safe_gap",
      target,
      anchor,
      detail: `${tieNote}为避免擅自批量重排其他记录，已阻止单条调整。`,
    };
  }

  const afterPosition = query.placement === "before" ? anchorSlot + 1 : anchorSlot + 2;
  const directionText =
    context.direction === "asc" ? "升序（值越小越靠前）" : "降序（值越大越靠前）";
  const neighborText = neighbor
    ? `相邻记录「${neighbor.name}」（${neighbor.orderValue}）与参照记录「${anchor.name}」（${anchor.orderValue}）之间`
    : `参照记录「${anchor.name}」（${anchor.orderValue}）边界侧`;

  const risks: string[] = [];
  if (context.submitsFullRecord) {
    risks.push("上游接口提交整条记录载荷，需确认非目标字段保持原值且不存在并发覆盖。");
  }
  risks.push(
    "本阶段仅为只读预览，未向业务系统发起任何写入；执行前需负责人明确审批并重新校验版本。",
  );

  return {
    kind: "ready",
    preview: {
      environment: context.environment,
      connectorName: context.connectorName,
      binding: context.binding,
      direction: context.direction,
      orderField: context.orderField,
      placement: query.placement,
      target,
      anchor,
      beforePosition: target.position,
      afterPosition,
      beforeValue: target.orderValue,
      afterValue,
      changedFields: [context.orderField],
      preservedFieldsNote: context.submitsFullRecord
        ? `仅修改 ${context.orderField}，其余业务字段按当前快照原样保留。`
        : `仅单字段更新 ${context.orderField}，不触碰其他字段。`,
      basis: `${directionText}，目标位置位于${neighborText}，选用中间整数值 ${afterValue}。`,
      risks,
    },
  };
}
