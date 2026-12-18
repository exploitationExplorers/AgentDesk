import { z } from "zod";
import {
  TeamRepository,
  TeamRepositoryInput,
  TeamRevision,
  TeamRoomGoal,
  TeamRoomRepositoryLimit,
  TeamSession,
} from "./team";

const Username = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(64)
  .regex(/^[a-z0-9._@-]+$/, "Username must use letters, digits or . _ @ -");

const Password = z.string().min(8).max(128);
const DisplayName = z.string().trim().min(1).max(80);

export const TeamAccountRegisterInviteInput = z.strictObject({
  mode: z.literal("invite"),
  username: Username,
  displayName: DisplayName,
  password: Password,
  inviteCode: z.string().trim().min(6).max(200),
});
export type TeamAccountRegisterInviteInput = z.infer<typeof TeamAccountRegisterInviteInput>;

const TeamAccountProjectInput = z
  .strictObject({
    name: z.string().trim().min(1).max(100),
    goal: TeamRoomGoal,
    repository: TeamRepository.optional(),
    baseRevision: TeamRevision.optional(),
    additionalRepositories: TeamRepositoryInput.array()
      .max(TeamRoomRepositoryLimit - 1)
      .optional(),
  })
  .refine(
    (value) => Boolean(value.repository) === Boolean(value.baseRevision),
    "Repository and baseRevision must be provided together",
  );

export const TeamAccountRegisterCreateInput = z.strictObject({
  mode: z.literal("create"),
  username: Username,
  displayName: DisplayName,
  password: Password,
  project: TeamAccountProjectInput,
});
export type TeamAccountRegisterCreateInput = z.infer<typeof TeamAccountRegisterCreateInput>;

export const TeamAccountRegisterInput = z.discriminatedUnion("mode", [
  TeamAccountRegisterInviteInput,
  TeamAccountRegisterCreateInput,
]);
export type TeamAccountRegisterInput = z.infer<typeof TeamAccountRegisterInput>;

export const TeamAccountLoginInput = z.strictObject({
  username: Username,
  password: Password,
});
export type TeamAccountLoginInput = z.infer<typeof TeamAccountLoginInput>;

export const TeamAccountProfile = z.object({
  id: z.string().min(1),
  username: z.string().min(1),
  displayName: z.string().min(1),
  createdAt: z.string(),
});
export type TeamAccountProfile = z.infer<typeof TeamAccountProfile>;

export const TeamAccountAuthResult = z.object({
  accountToken: z.string().min(1),
  account: TeamAccountProfile,
  sessions: z.array(TeamSession),
});
export type TeamAccountAuthResult = z.infer<typeof TeamAccountAuthResult>;
