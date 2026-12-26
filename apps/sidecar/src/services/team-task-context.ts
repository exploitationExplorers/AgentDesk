import {
  AppError,
  ErrorCode,
  TeamTaskKnowledgeInput,
  type TeamSkillPin,
  type TeamTask,
  type TeamTaskKnowledge,
} from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import type { TeamKnowledge } from "./team-knowledge";
import type { TeamTaskServiceDeps } from "./team-task-service";
import { leasedTask } from "./team-task-lease";
import { requireCapability } from "./team-access";
import type { TeamActor, RoomRecord } from "./team-room-record";
import type { TeamMemoryIndex } from "./team-memory-index";
import type { ProjectKnowledgeService } from "./project-knowledge";
import { reviewedMemory, reviewedContext } from "./team-memory";
import { activeRecall, bindSources, checkPins, taskMaterials } from "./team-recall";

export function readRunnerContext(
  deps: TeamTaskServiceDeps,
  actor: TeamActor,
  id: string,
  raw: unknown,
  memory: boolean,
) {
  const { lease, recallRevision } = TeamTaskKnowledgeInput.parse(raw);
  return deps.knowledge.contextForTask(async () => {
    const { record, me } = await deps.access(actor);
    const checkLease = () => leasedTask(record, actor, id, lease);
    const task = checkLease();
    requireCapability(record, me.id, "runner");
    if (memory && task.kind !== "develop")
      throw new AppError(ErrorCode.Forbidden, "TEAM_MEMORY_UNAVAILABLE");
    return { task, record, checkLease, recallRevision, pin: memory ? undefined : me.mount?.skill };
  });
}

export type AuthorizeTaskContext = () => Promise<{
  record: RoomRecord;
  task: TeamTask;
  checkLease: () => void;
  pin?: TeamSkillPin;
  recallRevision?: number;
}>;

export async function readTaskKnowledge(
  business: BusinessDatabase,
  authorize: AuthorizeTaskContext,
  forRoom: (id: string) => ProjectKnowledgeService,
  save: (record: RoomRecord, task: TeamTask) => Promise<unknown>,
  knowledgeService: TeamKnowledge,
  memoryIndex?: TeamMemoryIndex,
) {
  const read = async () => {
    const { record, task, checkLease, pin, recallRevision } = await authorize();
    const run = activeRecall(record, task, recallRevision);
    const query = [task.title, task.instructions, ...task.acceptance].join("\n");
    const reviewed =
      task.kind === "develop"
        ? await reviewedMemory(forRoom(task.roomId), task.roomId, "development")
        : { eligible: [], decisions: [] };
    if (run) checkPins(run, reviewed.eligible);
    const eligible = taskMaterials(reviewed.eligible, !!recallRevision);
    // Resolved conflicts may contain excerpts of a filtered-out experience.
    const allowed = new Set(eligible.map((entry) => entry.id));
    const decisions = reviewed.decisions.filter((c) =>
      c.evidence.every((e) => allowed.has(e.entryId)),
    );
    const skill =
      task.kind === "develop" && pin ? await knowledgeService.skill(task.roomId, pin) : undefined;
    checkLease();
    return {
      record,
      task,
      query,
      reviewed: { eligible, decisions },
      skill,
      run,
      recallRevision,
      checkLease,
    };
  };
  // Rank outside the transaction, then bind only sources still readable under the same lease.
  const initial = memoryIndex ? await business.transaction(read).immediate() : undefined;
  const indexed = initial?.reviewed.eligible;
  const scores =
    initial && indexed?.length
      ? await memoryIndex?.rank(initial.task.roomId, indexed, initial.query).catch(() => undefined)
      : undefined;
  return business
    .transaction(async () => {
      const { record, task, query, reviewed, skill, run, recallRevision, checkLease } =
        await read();
      if (
        initial &&
        (task.attempt !== initial.task.attempt ||
          task.id !== initial.task.id ||
          task.roomId !== initial.task.roomId ||
          query !== initial.query)
      )
        throw new AppError(ErrorCode.Conflict, "TEAM_TASK_CONTEXT_CHANGED");
      const context = reviewedContext(reviewed, query, undefined, scores, indexed);
      const knowledge = skill ? withPinnedSkill(context, skill) : (context ?? null);
      if (run && recallRevision) {
        bindSources(run, reviewed.eligible, knowledge);
        await save(record, task);
        checkLease();
      }
      return { task, tasks: record.tasks, knowledge };
    })
    .immediate();
}

function withPinnedSkill(
  context: ReturnType<typeof reviewedContext>,
  {
    content,
    source,
    title,
    version,
    entryId,
    projectId,
  }: Awaited<ReturnType<TeamKnowledge["skill"]>>,
): TeamTaskKnowledge {
  const text = JSON.stringify({ source, version, excerpt: content });
  if (text.length > 20000) throw new AppError(ErrorCode.Conflict, "TEAM_SKILL_UNAVAILABLE");
  const reference = { source, title, version, entryId, projectId };
  if (!context || text.length + context.text.length + 2 > 20000)
    return { text, references: [reference] };
  return {
    text: `${text}\n\n${context.text}`,
    references: [reference, ...context.references.filter((ref) => ref.entryId !== entryId)],
  };
}
