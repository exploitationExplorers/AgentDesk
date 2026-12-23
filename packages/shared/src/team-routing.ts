import type { TeamMember, TeamRepositoryBinding, TeamTask } from "./contracts/team";

const heartbeatWindowMs = 15_000;

export interface WorkerMatchFilter {
  minProtocolVersion?: number;
  requiredTool?: string;
}

export function repositoryCapabilities(member: TeamMember, repositoryId: string) {
  // Legacy hosts only report one set of checks. It is ambiguous across checkouts.
  if (member.workerRepositoryCapabilities) return member.workerRepositoryCapabilities[repositoryId];
  return Object.keys(member.workerRepositorySeenAt ?? {}).length === 1
    ? member.workerCapabilities
    : undefined;
}

export function teamDeliveryChecksPassed(task: TeamTask) {
  const checks = task.delivery?.checks;
  return (
    !!checks?.length &&
    checks.every((check) => check.exitCode === 0) &&
    (!task.requiredCheck || checks.some((check) => check.name === task.requiredCheck))
  );
}

export function repositoryWorkerAvailable(
  member: TeamMember,
  repositoryId: string,
  now: number,
  filter?: WorkerMatchFilter,
) {
  const heartbeat = member.workerRepositorySeenAt?.[repositoryId];
  if (member.mount?.active === false || (member.mount && member.mount.surface !== "code"))
    return false;
  if (member.revoked || !member.connectedAt || !member.executor || !heartbeat) return false;
  const age = now - Date.parse(heartbeat);
  if (!Number.isFinite(age) || age < 0 || age >= heartbeatWindowMs) return false;
  const capabilities = repositoryCapabilities(member, repositoryId);
  if (filter?.minProtocolVersion && capabilities) {
    if (capabilities.protocolVersion < filter.minProtocolVersion) return false;
  }
  if (filter?.requiredTool) {
    if (!capabilities?.tools.includes(filter.requiredTool)) return false;
  }
  return true;
}

// Reserve scarce workers first. Count open work, then prefer the freshest repository heartbeat.
export function matchTeamSteps(
  repositories: readonly TeamRepositoryBinding[],
  members: readonly TeamMember[],
  tasks: readonly TeamTask[],
  now: number,
  filter?: WorkerMatchFilter | ((position: number) => WorkerMatchFilter),
) {
  const load = new Map<string, number>();
  const reserve = (id: string) => load.set(id, (load.get(id) ?? 0) + 1);
  for (const task of tasks) {
    if (task.status === "running" || task.status === "queued") reserve(task.assigneeId);
  }
  const candidates = repositories.map((repository, position) => ({
    position,
    repositoryId: repository.id,
    workers: members.filter((member) =>
      repositoryWorkerAvailable(
        member,
        repository.id,
        now,
        typeof filter === "function" ? filter(position) : filter,
      ),
    ),
  }));
  const matches = new Map<number, TeamMember>();
  for (const { position, repositoryId, workers } of candidates.sort(
    (left, right) => left.workers.length - right.workers.length,
  )) {
    const [selected] = workers.sort((left, right) => {
      const loadDiff = (load.get(left.id) ?? 0) - (load.get(right.id) ?? 0);
      if (loadDiff !== 0) return loadDiff;
      const leftSeen = Date.parse(left.workerRepositorySeenAt?.[repositoryId] ?? "0");
      const rightSeen = Date.parse(right.workerRepositorySeenAt?.[repositoryId] ?? "0");
      return rightSeen - leftSeen;
    });
    if (!selected) continue;
    matches.set(position, selected);
    reserve(selected.id);
  }
  return matches;
}

export function matchTeamWorkers(
  repositories: readonly TeamRepositoryBinding[],
  members: readonly TeamMember[],
  tasks: readonly TeamTask[],
  now: number,
  filter?: WorkerMatchFilter,
) {
  const matches = matchTeamSteps(repositories, members, tasks, now, filter);
  return new Map([...matches].map(([index, member]) => [repositories[index]!.id, member] as const));
}
