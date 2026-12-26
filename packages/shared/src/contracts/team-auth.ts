import { z } from "zod";
import { TeamBusinessRole } from "./team-access";
import { TeamMember, TeamSession } from "./team";
import { TeamAccountProjectInput, TeamProjectSetupCode } from "./team-project-setup";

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

export const TeamAccountProvisionInput = z.strictObject({
  displayName: DisplayName,
  role: TeamBusinessRole,
  username: Username.optional(),
  password: Password.optional(),
});
export type TeamAccountProvisionInput = z.infer<typeof TeamAccountProvisionInput>;

export const TeamAccountProvisionResult = z.object({
  member: TeamMember,
  account: TeamAccountProfile,
  username: z.string().min(1),
  initialPassword: z.string().min(8),
  role: TeamBusinessRole,
});
export type TeamAccountProvisionResult = z.infer<typeof TeamAccountProvisionResult>;

export const TeamAccountRosterEntry = z.object({
  accountId: z.string().min(1),
  username: z.string().min(1),
  displayName: z.string().min(1),
  memberId: z.string().min(1),
  role: TeamBusinessRole,
  revoked: z.boolean(),
  createdAt: z.string(),
});
export type TeamAccountRosterEntry = z.infer<typeof TeamAccountRosterEntry>;

export const TeamAccountResetPasswordInput = z.strictObject({
  accountId: z.string().trim().min(1).max(128),
  password: Password.optional(),
});
export type TeamAccountResetPasswordInput = z.infer<typeof TeamAccountResetPasswordInput>;

export const TeamAccountResetPasswordResult = z.object({
  accountId: z.string().min(1),
  username: z.string().min(1),
  initialPassword: z.string().min(8),
});
export type TeamAccountResetPasswordResult = z.infer<typeof TeamAccountResetPasswordResult>;

export const TeamAccountSetupInput = TeamAccountRegisterCreateInput.extend({
  mode: z.literal("setup"),
  code: TeamProjectSetupCode,
});
export const TeamPortalInput = z.discriminatedUnion("mode", [
  TeamAccountSetupInput,
  TeamAccountRegisterInviteInput.extend({ inviteCode: TeamProjectSetupCode }),
  TeamAccountLoginInput.extend({ mode: z.literal("login") }),
]);
export type TeamPortalInput = z.infer<typeof TeamPortalInput>;
export const TeamPortalAccess = TeamAccountAuthResult.omit({ accountToken: true });
export type TeamPortalAccess = z.infer<typeof TeamPortalAccess>;
