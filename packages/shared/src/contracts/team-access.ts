import { z } from "zod";
import { currentProjectKnowledgeReview, type ProjectKnowledgeEntry } from "./project-knowledge";
import type { TeamMember, TeamRoom } from "./team";

export const TeamBusinessRole = z.enum(["member", "operations", "product", "engineering"]);
export type TeamBusinessRole = z.infer<typeof TeamBusinessRole>;
export const TeamSurface = z.enum(["web", "app", "api", "code"]);
export const TeamCapability = z.enum([
  "plan",
  "knowledge",
  "runner",
  "goal",
  "image",
  "testOrder",
  "productionOrder",
  "testImport",
  "web",
  "api",
  "app",
]);
export type TeamCapability = z.infer<typeof TeamCapability>;
export const TeamGrant = z.enum(["allow", "review", "deny"]);
export type TeamGrant = z.infer<typeof TeamGrant>;
const Rule = z.strictObject({
  role: TeamBusinessRole,
  capability: TeamCapability,
  grant: TeamGrant,
});
export const TeamAccessPolicy = z.object({
  revision: z.number().int().nonnegative(),
  rules: Rule.array(),
});
export const TeamSkillPin = z.strictObject({
  entryId: z.string().min(1),
  version: z.number().int().positive(),
});
export type TeamSkillPin = z.infer<typeof TeamSkillPin>;
export const TeamMount = z.strictObject({
  active: z.boolean(),
  surface: TeamSurface,
  skill: TeamSkillPin.optional(),
});
export type TeamMount = z.infer<typeof TeamMount>;
const revision = z.number().int().nonnegative();
export const TeamAccessChange = z.discriminatedUnion("kind", [
  Rule.extend({ kind: z.literal("grant"), revision }),
  z.strictObject({ kind: z.literal("role"), revision, memberId: z.uuid(), role: TeamBusinessRole }),
  z.strictObject({
    kind: z.literal("mount"),
    revision,
    memberId: z.uuid(),
    connectedAt: z.iso.datetime(),
    mount: TeamMount,
  }),
]);
export type TeamAccessChange = z.infer<typeof TeamAccessChange>;

// A grant permits a proposal only. No matrix setting can skip a write approval.
export function positiveTeamGrant(capability: TeamCapability): TeamGrant {
  return ["goal", "image", "testOrder", "productionOrder"].includes(capability)
    ? "review"
    : "allow";
}
const defaults: Record<TeamBusinessRole, readonly TeamCapability[]> = {
  member: ["runner", "goal", "image", "testOrder"],
  operations: ["plan", "image", "testOrder", "app", "web"],
  product: ["plan", "knowledge", "goal", "api"],
  engineering: ["plan", "runner", "goal", "web", "api", "app"],
};
export function teamRole(member: TeamMember) {
  return member.role === "owner" ? "owner" : (member.businessRole ?? "member");
}
export function teamGrant(
  room: TeamRoom,
  role: TeamBusinessRole | "owner",
  capability: TeamCapability,
): TeamGrant {
  const positive = positiveTeamGrant(capability);
  if (role === "owner") return positive;
  const override = room.access?.rules.find(
    (rule) => rule.role === role && rule.capability === capability,
  );
  if (override) return override.grant === positive ? positive : "deny";
  return defaults[role]?.includes(capability) ? positive : "deny";
}
export function teamCan(room: TeamRoom, member: TeamMember, capability: TeamCapability) {
  return (
    !member.revoked &&
    member.roomId === room.id &&
    teamGrant(room, teamRole(member), capability) !== "deny"
  );
}
export function teamCanRunCode(room: TeamRoom, member: TeamMember) {
  return (
    teamCan(room, member, "runner") &&
    (!member.mount || (member.mount.active && member.mount.surface === "code"))
  );
}
export function isTeamSkillSource(source: string) {
  return /(^|[./_-])skill\.md$/i.test(source);
}
export function approvedTeamSkills(entries: ProjectKnowledgeEntry[], now = Date.now()) {
  return entries.flatMap((entry) => {
    const review = currentProjectKnowledgeReview(entry);
    const revision = entry.revisions.find((item) => item.version === entry.approvedVersion);
    if (
      !revision ||
      !review ||
      (review.reviewDueAt && Date.parse(review.reviewDueAt) <= now) ||
      !isTeamSkillSource(revision.source) ||
      revision.content.length > 12000
    )
      return [];
    return [{ ...revision, entryId: entry.id, projectId: entry.projectId }];
  });
}
