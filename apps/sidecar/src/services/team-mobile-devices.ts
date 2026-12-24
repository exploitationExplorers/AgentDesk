import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  TeamMobileDevicePairing,
  TeamMobileNotificationRegistration,
} from "@agentdesk/shared";
import type { TeamMember, TeamMobileDevice, TeamMobileSession, TeamRoom } from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import type { TeamActor } from "./team";
import type { AsyncDocumentRepository } from "./storage/async-ports";

export interface TeamCredential {
  id: string;
  roomId: string;
  memberId?: string;
  connectionId?: string;
  replaceConnectionId?: string;
  kind: "invite" | "pair" | "human" | "agent" | "mobile-pair" | "mobile";
  expiresAt: number;
  device?: TeamMobileDevice;
  notification?: { token: string; platform: "ios" | "android" | "web"; registeredAt: string };
}

const pairingTtlMs = 10 * 60_000;
const deviceTtlMs = 30 * 24 * 60 * 60_000;
const deviceLimit = 10;

function credentialHash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export class TeamMobileDevices {
  constructor(
    private readonly business: BusinessDatabase,
    private readonly credentials: AsyncDocumentRepository<TeamCredential>,
    private readonly authorize: (
      actor: TeamActor,
      owner?: boolean,
    ) => Promise<{ room: TeamRoom; member: TeamMember }>,
    private readonly onRevoked: (roomId: string, credentialId: string) => void,
  ) {}

  private async manage(actor: TeamActor) {
    if (actor.kind !== "human" || actor.deviceId) {
      throw new AppError(ErrorCode.Forbidden, "Manage mobile devices from a browser session");
    }
    await this.authorize(actor, true);
  }

  async issueCode(actor: TeamActor) {
    return this.business
      .transaction(async () => {
        await this.manage(actor);
        for (const credential of await this.credentials.list()) {
          if (credential.kind === "mobile-pair" && credential.memberId === actor.memberId) {
            await this.credentials.delete(credential.id);
          }
        }
        const code = `mobile_${randomBytes(32).toString("base64url")}`;
        const expiresAt = Date.now() + pairingTtlMs;
        await this.credentials.put({
          id: credentialHash(code),
          kind: "mobile-pair",
          roomId: actor.roomId,
          memberId: actor.memberId,
          expiresAt,
        });
        return { code, expiresAt: new Date(expiresAt).toISOString() };
      })
      .immediate();
  }

  async pair(raw: unknown): Promise<TeamMobileSession> {
    const { code, name } = TeamMobileDevicePairing.parse(raw);
    return this.business
      .transaction(async () => {
        const ticket = await this.credentials.get(credentialHash(code));
        if (ticket?.kind !== "mobile-pair" || !ticket.memberId || ticket.expiresAt <= Date.now()) {
          throw new AppError(ErrorCode.Unauthorized, "Mobile pairing code is invalid or expired");
        }
        const { room, member } = await this.authorize({
          roomId: ticket.roomId,
          memberId: ticket.memberId,
          kind: "human",
        });
        if (
          (await this.activeDevices(room.id)).filter(({ device }) => device.memberId === member.id)
            .length >= deviceLimit
        ) {
          throw new AppError(
            ErrorCode.Conflict,
            "Revoke an existing mobile device before pairing another",
          );
        }
        const expiresAt = Date.now() + deviceTtlMs;
        const device = {
          id: randomUUID(),
          memberId: member.id,
          name,
          expiresAt: new Date(expiresAt).toISOString(),
        };
        const token = randomBytes(32).toString("base64url");
        await this.credentials.delete(ticket.id);
        await this.credentials.put({
          id: credentialHash(token),
          kind: "mobile",
          roomId: room.id,
          memberId: member.id,
          expiresAt,
          device,
        });
        return { token, member, room, device };
      })
      .immediate();
  }

  private async activeDevices(roomId: string) {
    const now = Date.now();
    return (await this.credentials.list()).flatMap((credential) =>
      credential.kind === "mobile" &&
      credential.roomId === roomId &&
      credential.expiresAt > now &&
      credential.device
        ? [{ credentialId: credential.id, device: credential.device }]
        : [],
    );
  }

  async list(actor: TeamActor): Promise<TeamMobileDevice[]> {
    await this.manage(actor);
    const { member } = await this.authorize(actor);
    return (await this.activeDevices(actor.roomId))
      .map(({ device }) => device)
      .filter((device) => device.memberId === member.id || member.role === "owner");
  }

  async registerNotification(actor: TeamActor, raw: unknown): Promise<{ ok: true }> {
    const input = TeamMobileNotificationRegistration.parse(raw);
    if (!actor.deviceId || !actor.credentialId)
      throw new AppError(ErrorCode.Forbidden, "Register notifications from a mobile session");
    await this.authorize(actor, true);
    const updated = await this.credentials.update(actor.credentialId, (credential) => ({
      ...credential,
      notification: { ...input, registeredAt: new Date().toISOString() },
    }));
    if (!updated) throw new AppError(ErrorCode.Unauthorized, "Mobile device is no longer active");
    return { ok: true };
  }

  async notifyApproval(roomId: string, approvalId: string, label: string): Promise<void> {
    const tokens = (await this.credentials.list())
      .filter(
        (credential) =>
          credential.kind === "mobile" &&
          credential.roomId === roomId &&
          credential.expiresAt > Date.now() &&
          credential.notification,
      )
      .map((credential) => credential.notification!.token);
    if (!tokens.length) return;
    const messages = tokens.map((to) => ({
      to,
      title: "AgentDesk approval required",
      body: label,
      sound: "default",
      data: {
        url: `agentdesk-mobile://approval?roomId=${encodeURIComponent(roomId)}&approvalId=${encodeURIComponent(approvalId)}`,
        roomId,
        approvalId,
      },
    }));
    try {
      await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(messages),
        signal: AbortSignal.timeout(5_000),
      });
    } catch {
      // Push delivery is best-effort; the in-app approval list remains authoritative.
    }
  }

  async revoke(actor: TeamActor, deviceId: string) {
    const credentialId = await this.business
      .transaction(async () => {
        await this.authorize(actor);
        if (actor.kind !== "human" || (actor.deviceId && actor.deviceId !== deviceId)) {
          throw new AppError(ErrorCode.Forbidden, "Mobile device is outside this session's scope");
        }
        const entry = (await this.activeDevices(actor.roomId)).find(
          ({ device }) => device.id === deviceId,
        );
        if (!entry) throw new AppError(ErrorCode.NotFound, "Mobile device not found");
        if (entry.device.memberId !== actor.memberId) await this.authorize(actor, true);
        await this.credentials.delete(entry.credentialId);
        return entry.credentialId;
      })
      .immediate();
    this.onRevoked(actor.roomId, credentialId);
    return { ok: true };
  }
}
