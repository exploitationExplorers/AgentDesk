import {
  TeamSopEvidence,
  TeamSopLesson,
  TeamSopLessonReview,
  TeamSopReceiptIndex,
  teamSopSourcePrefix,
  type ProjectKnowledgeEntry,
} from "@agentdesk/shared";
import { nowIso } from "../util";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { ProjectKnowledgeService } from "./project-knowledge";
import { sopEntry } from "./team-knowledge-store";
import { selectReviewedMemory } from "./team-memory";
import {
  conflict,
  executable,
  findRun,
  playbook,
  type RoomAutomationRecord,
  type StoredRun,
} from "./team-sop-run";

interface Decision {
  id: string;
  memberId: string;
  review: TeamSopLessonReview;
  at: string;
  entryId?: string;
}

function candidate(state: RoomAutomationRecord, run: StoredRun, ownerId: string) {
  const book = playbook(state, run.sopId);
  const proof = TeamSopEvidence.safeParse(run.evidence);
  const sign = run.receipts[2];
  if (
    !executable(book) ||
    run.status !== "completed" ||
    run.totalSteps !== 3 ||
    run.currentStepIndex !== 2 ||
    !proof.success ||
    proof.data.digest !== run.sourceDigest ||
    !sign ||
    sign.by !== ownerId ||
    run.receipts.length !== 3 ||
    new Set(run.receipts.map((r) => r.id)).size !== 3 ||
    !run.receipts.every(
      (r, i) => r.tool === book.steps[i]?.tool && r.step === i && r.digest === run.sourceDigest,
    )
  )
    return;
  // Only validated aggregate counts enter memory. Never reuse a playbook title, chat text or archive field.
  const { rows, duplicates, formulas, fixes } = proof.data;
  return TeamSopLesson.parse({
    runId: run.id,
    revision: run.revision,
    receiptId: sign.id,
    status: "pending",
    title: "台球器材清单预检 · ZIP",
    content: `本次只读预检共 ${rows} 行器材。核对 Items 工作表的 SKU 唯一性、Price 空值与公式。发现重复编号 ${duplicates} 处、公式 ${formulas} 处，建议修正 ${fixes} 处。人工核对后由负责人签发，预检结果不授权写入业务系统。`,
  });
}

export class SopLessons {
  constructor(
    private readonly knowledge: ProjectKnowledgeService,
    private readonly decisions: AsyncDocumentRepository<Decision>,
  ) {}

  private async snapshot(id: string) {
    const entries = await this.knowledge.list(id);
    const conflicts = await this.knowledge.conflicts.list(id, entries);
    const { eligible } = selectReviewedMemory(id, entries, conflicts, "development", Date.now());
    const live = new Set(eligible.map((e) => e.id));
    return new Map(entries.filter(sopEntry).map((e) => [e.id, { entry: e, live: live.has(e.id) }]));
  }

  async index(state: RoomAutomationRecord, ownerId?: string) {
    const items: TeamSopReceiptIndex["items"] = state.runs.map((run) => ({
      runId: run.id,
      revision: run.revision,
      expired: false,
      lessonStatus:
        ownerId && run.status === "completed" ? candidate(state, run, ownerId)?.status : undefined,
    }));
    if (ownerId) {
      const decisions = await this.decisions.list();
      if (!decisions.length) return TeamSopReceiptIndex.parse({ roomId: state.id, items });
      const snapshot = await this.snapshot(state.id);
      const current = new Map(items.map((i) => [i.runId, i]));
      for (const d of decisions) {
        const item = current.get(d.id);
        const { status: lessonStatus, entryId } = decisionStatus(d, snapshot);
        const status = { lessonStatus, entryId };
        if (item) Object.assign(item, status);
        else if (d.entryId)
          items.push({ runId: d.id, revision: d.review.revision, expired: true, ...status });
      }
    }
    return TeamSopReceiptIndex.parse({ roomId: state.id, items });
  }

  async access(state: RoomAutomationRecord, ownerId: string, id: string, raw?: unknown) {
    const base = candidate(state, findRun(state, id), ownerId);
    if (!base) conflict("TEAM_SOP_NOT_SIGNED");
    const review = raw === undefined ? undefined : TeamSopLessonReview.parse(raw);
    if (review && (review.revision !== base.revision || review.receiptId !== base.receiptId))
      conflict();
    const previous = await this.decisions.get(id);
    if (previous) {
      const snapshot = await this.snapshot(state.id);
      const result = decisionStatus(previous, snapshot);
      if (
        review &&
        (previous.memberId !== ownerId ||
          review.requestId !== previous.review.requestId ||
          review.action !== previous.review.action ||
          result.status === "withdrawn" ||
          result.status === "inactive")
      )
        conflict();
      const entry = result.entryId ? snapshot.get(result.entryId)?.entry : undefined;
      const latest = entry?.revisions.find((r) => r.version === entry.approvedVersion);
      return TeamSopLesson.parse({ ...base, ...result, content: latest?.content ?? base.content });
    }
    if (!review) return base;
    if ((await this.decisions.list()).some((d) => d.review.requestId === review.requestId))
      conflict("TEAM_SOP_REQUEST_CONFLICT");
    const decision: Decision = { id, memberId: ownerId, review, at: nowIso() };
    if (review.action === "approve") {
      const entry = await this.knowledge.create(state.id, {
        title: base.title,
        content: base.content,
        source: teamSopSourcePrefix + id,
      });
      await this.knowledge.approve(state.id, entry.id, {
        version: 1,
        expectedLatestVersion: 1,
        expectedReviewCount: 0,
      });
      decision.entryId = entry.id;
    }
    await this.decisions.put(decision);
    return TeamSopLesson.parse({
      ...base,
      ...decisionStatus(decision, await this.snapshot(state.id)),
    });
  }
}

function decisionStatus(
  decision: Decision,
  snapshot: Map<string, { entry: ProjectKnowledgeEntry; live: boolean }>,
): Pick<TeamSopLesson, "status" | "entryId"> {
  const { entryId } = decision;
  if (!entryId) return { status: "dismissed" };
  const item = snapshot.get(entryId);
  if (!item || item.entry.revisions[0]?.source !== teamSopSourcePrefix + decision.id)
    return { status: "inactive" };
  return {
    entryId,
    status: item.entry.withdrawnAt ? "withdrawn" : item.live ? "approved" : "inactive",
  };
}
