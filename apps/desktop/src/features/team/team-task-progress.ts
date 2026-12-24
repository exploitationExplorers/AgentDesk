import legacyProgressStrings from "./team-task-progress-legacy.json";

export type TeamTaskProgressKey =
  | "connectionRevoked"
  | "claimedWaitingConfirm"
  | "deliveredWaitingReview"
  | "leaseExpired"
  | "claimedOnWebWaitingRunner";

type LegacyTeamTaskProgressKey = Exclude<TeamTaskProgressKey, "connectionRevoked">;

// Historical Chinese system progress messages live in JSON to keep source files locale-neutral.
const LEGACY_PROGRESS_STRINGS: Readonly<Record<LegacyTeamTaskProgressKey, string>> =
  legacyProgressStrings;

const PROGRESS_KEY_BY_RAW: ReadonlyMap<string, TeamTaskProgressKey> = new Map<
  string,
  TeamTaskProgressKey
>([
  ["TEAM_CONNECTION_REVOKED", "connectionRevoked"],
  [LEGACY_PROGRESS_STRINGS.claimedWaitingConfirm, "claimedWaitingConfirm"],
  [LEGACY_PROGRESS_STRINGS.deliveredWaitingReview, "deliveredWaitingReview"],
  [LEGACY_PROGRESS_STRINGS.leaseExpired, "leaseExpired"],
  [LEGACY_PROGRESS_STRINGS.claimedOnWebWaitingRunner, "claimedOnWebWaitingRunner"],
]);

export function teamTaskProgressKey(progress: string): TeamTaskProgressKey | undefined {
  return PROGRESS_KEY_BY_RAW.get(progress);
}

export function formatTeamTaskProgress(
  progress: string,
  translate: (key: TeamTaskProgressKey) => string,
): string {
  const key = teamTaskProgressKey(progress);
  return key ? translate(key) : progress;
}
