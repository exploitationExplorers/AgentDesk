import { z } from "zod";
import { TeamSkillPin } from "./team-access";
import { TeamOrderRecordId } from "./team-order-operation";

export const TeamCheckSurface = z.enum(["web", "app", "api"]);
export const TeamCheckResult = z.strictObject({
  position: z.number().int().positive(),
  evidenceSha256: z.string().regex(/^[a-f0-9]{64}$/),
  observedAt: z.iso.datetime(),
});
export const TeamSurfaceCheck = z.object({
  id: z.uuid(),
  memberId: z.uuid(),
  connectedAt: z.iso.datetime(),
  surface: TeamCheckSurface,
  skill: TeamSkillPin,
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  superseded: z.boolean().optional(),
  result: TeamCheckResult.extend({ matches: z.boolean() }).optional(),
});
export type TeamSurfaceCheck = z.infer<typeof TeamSurfaceCheck>;
export const TeamCheckAssignment = TeamSurfaceCheck.pick({
  id: true,
  surface: true,
  skill: true,
  createdAt: true,
  expiresAt: true,
}).extend({
  roomId: z.uuid(),
  operationId: z.uuid(),
  targetId: TeamOrderRecordId,
  environment: z.literal("test"),
});
export const TeamCheckSubmission = TeamCheckResult.extend({
  id: z.uuid(),
  operationId: z.uuid(),
  surface: TeamCheckSurface,
});
