import type { TeamMember, TeamRepositoryBinding, TeamTask } from "./contracts/team";

const heartbeatWindowMs = 15_000;

type WorkerCandidate = TeamMember & { assignedConnectionId?: string };

// Never inherit the member's aggregate checks: they may belong to a sibling connection.
export function teamWorkerCandidates(member: TeamMember, now: number): WorkerCandidate[] {
  if (member.revoked) return [];
  if (!member.connections) return [member];
  return member.connections.flatMap((connection, index) => {
    if ((member.mount && index !== 0) || !(Date.parse(connection.expiresAt) > now)) return [];
    return [
      {
        ...member,
        assignedConnectionId: connection.id,
        executor: connection.name,
        connectedAt: connection.connectedAt,
        workerSeenAt: connection.workerSeenAt,
        workerCapabilities: connection.workerCapabilities,
        workerRepositorySeenAt: connection.workerRepositorySeenAt,
        workerRepositoryCapabilities: connection.workerRepositoryCapabilities,
      },
    ];
  });
}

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
  const workers = members.flatMap((member) => teamWorkerCandidates(member, now));
  const load = new Map<string, number>();
  const reserve = (id: string) => load.set(id, (load.get(id) ?? 0) + 1);
  for (const task of tasks) {
    if (task.status === "running" || task.status === "queued")
      reserve(task.assignedConnectionId ?? task.runnerConnectionId ?? task.assigneeId);
  }
  const candidates = repositories.map((repository, position) => ({
    position,
    repositoryId: repository.id,
    workers: workers.filter((member) =>
      repositoryWorkerAvailable(
        member,
        repository.id,
        now,
        typeof filter === "function" ? filter(position) : filter,
      ),
    ),
  }));
  const matches = new Map<number, WorkerCandidate>();
  const workload = (candidate: WorkerCandidate) =>
    (load.get(candidate.id) ?? 0) +
    (candidate.assignedConnectionId && candidate.assignedConnectionId !== candidate.id
      ? (load.get(candidate.assignedConnectionId) ?? 0)
      : 0);
  for (const { position, repositoryId, workers } of candidates.sort(
    (left, right) => left.workers.length - right.workers.length,
  )) {
    const [selected] = workers.sort((left, right) => {
      const loadDiff = workload(left) - workload(right);
      if (loadDiff !== 0) return loadDiff;
      const leftSeen = Date.parse(left.workerRepositorySeenAt?.[repositoryId] ?? "0");
      const rightSeen = Date.parse(right.workerRepositorySeenAt?.[repositoryId] ?? "0");
      return rightSeen - leftSeen;
    });
    if (!selected) continue;
    matches.set(position, selected);
    reserve(selected.assignedConnectionId ?? selected.id);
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
