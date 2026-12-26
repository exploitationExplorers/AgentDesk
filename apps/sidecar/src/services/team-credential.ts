import legacyErrors from "./team-discussion-legacy-errors.json";
import { ErrorCode, AppError } from "@agentdesk/shared";
import type { RoomRecord, TeamActor } from "./team-room-record";
import { randomBytes, createHash } from "node:crypto";
import type { TeamCredential } from "./team-mobile-devices";
import type { AsyncDocumentRepository } from "./storage/async-ports";
export async function issueTeamCredential(
  credentials: AsyncDocumentRepository<TeamCredential>,
  kind: Exclude<TeamCredential["kind"], "mobile" | "mobile-pair">,
  roomId: string,
  memberId?: string,
  binding?: Pick<TeamCredential, "connectionId" | "replaceConnectionId">,
) {
  for (const old of await credentials.list())
    if (old.expiresAt <= Date.now()) await credentials.delete(old.id);
  const code = randomBytes(32).toString("base64url");
  const ttl = kind === "invite" ? 86400_000 : kind === "pair" ? 600_000 : 30 * 86400_000;
  const expiresAt = Date.now() + ttl;
  await credentials.put({
    ...binding,
    id: createHash("sha256").update(code).digest("hex"),
    kind,
    roomId,
    memberId,
    expiresAt,
  });
  return { code, expiresAt: new Date(expiresAt).toISOString() };
}
export async function authenticateTeamCredential(
  credentials: AsyncDocumentRepository<TeamCredential>,
  records: AsyncDocumentRepository<RoomRecord>,
  token: string,
): Promise<TeamActor> {
  const credential = await credentials.get(createHash("sha256").update(token).digest("hex"));
  if (
    !credential ||
    credential.expiresAt <= Date.now() ||
    !credential.memberId ||
    (credential.kind !== "human" &&
      credential.kind !== "agent" &&
      (credential.kind !== "mobile" || !credential.device))
  )
    throw new AppError(ErrorCode.Unauthorized, legacyErrors.sessionExpired);
  const record = await records.get(credential.roomId);
  if (!record?.members.some((member) => member.id === credential.memberId && !member.revoked))
    throw new AppError(ErrorCode.Unauthorized, legacyErrors.memberRevoked);
  return {
    roomId: credential.roomId,
    memberId: credential.memberId,
    kind: credential.kind === "agent" ? "agent" : "human",
    credentialId: credential.id,
    connectionId:
      credential.kind === "agent" ? (credential.connectionId ?? credential.memberId) : undefined,
    deviceId: credential.device?.id,
  };
}

export async function isCurrentTeamCredential(
  credentials: AsyncDocumentRepository<TeamCredential>,
  actor: TeamActor,
) {
  if (!actor.credentialId) return true;
  const credential = await credentials.get(actor.credentialId);
  return (
    !!credential &&
    credential.expiresAt > Date.now() &&
    credential.roomId === actor.roomId &&
    credential.memberId === actor.memberId &&
    (credential.kind !== "agent" ||
      (credential.connectionId ?? credential.memberId) === actor.connectionId)
  );
}
