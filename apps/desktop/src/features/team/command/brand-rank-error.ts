import { TeamHttpError } from "../team-api";

const errors = {
  TEAM_RANK_UNAVAILABLE: "brand.unavailable",
  TEAM_RANK_SYNTAX: "brand.syntax",
  TEAM_RANK_STALE: "brand.stale",
  TEAM_RANK_NAME: "brand.name",
  TEAM_RANK_POSITION: "brand.position",
  TEAM_RANK_BLOCKED: "brand.blocked",
  TEAM_RANK_DISABLED: "brand.disabled",
} as const;
export function brandRankError(error: unknown) {
  const code = error instanceof TeamHttpError ? error.serverMessage : undefined;
  return code && Object.hasOwn(errors, code) ? errors[code as keyof typeof errors] : "brand.fail";
}
