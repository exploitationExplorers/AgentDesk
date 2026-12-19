import { z } from "zod";
import { TeamRoomCreationInput } from "./team";

const hasRepositoryForRevision = (value: { repository?: string; baseRevision?: string }) =>
  !value.baseRevision || !!value.repository;
const TeamRoomSetupFields = z.strictObject(TeamRoomCreationInput.shape);
export const TeamRoomSetupInput = TeamRoomSetupFields.refine(hasRepositoryForRevision);
export type TeamRoomSetupInput = z.infer<typeof TeamRoomSetupInput>;
export const TeamAccountProjectInput = TeamRoomSetupFields.omit({ ownerName: true }).refine(
  hasRepositoryForRevision,
);

export const TeamProjectSetupCode = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const TeamProjectSetupInput = z.strictObject({
  code: TeamProjectSetupCode,
  project: TeamRoomSetupInput,
});
export const TeamProjectSetupGrant = z.object({
  code: TeamProjectSetupCode,
  expiresAt: z.iso.datetime(),
});
