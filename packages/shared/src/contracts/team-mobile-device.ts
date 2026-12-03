import { z } from "zod";
import { TeamSession } from "./team";
import { TeamOperationAction } from "./team-operation";

export const TeamMobileDeviceCode = z.string().regex(/^mobile_[A-Za-z0-9_-]{43}$/);
export const TeamMobileDevicePairing = z.strictObject({
  code: TeamMobileDeviceCode,
  name: z.string().trim().min(1).max(80),
});
export const TeamMobileDevice = z.object({
  id: z.uuid(),
  memberId: z.uuid(),
  name: z.string(),
  expiresAt: z.iso.datetime(),
});
export type TeamMobileDevice = z.infer<typeof TeamMobileDevice>;
export const TeamMobileSession = TeamSession.extend({ device: TeamMobileDevice });
export type TeamMobileSession = z.infer<typeof TeamMobileSession>;

export const TeamMobileApprovalInput = TeamOperationAction.extend({
  action: z.enum(["approve", "reject"]),
});
export type TeamMobileApprovalInput = z.infer<typeof TeamMobileApprovalInput>;

export const TeamMobileNotificationRegistration = z.object({
  token: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .regex(/^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$/),
  platform: z.enum(["ios", "android", "web"]),
});
export type TeamMobileNotificationRegistration = z.infer<typeof TeamMobileNotificationRegistration>;
