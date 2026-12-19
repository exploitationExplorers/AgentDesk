import { randomBytes, randomInt } from "node:crypto";
import type { TeamBusinessRole, TeamCapability } from "@agentdesk/shared";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { TeamActor, TeamService } from "./team";
import type { TeamAccountSessionRecord } from "./team-auth";

const ROLE_PREFIX: Record<TeamBusinessRole, string> = {
  operations: "ops",
  engineering: "dev",
  product: "pm",
  member: "mem",
};

const ROLE_DEFAULT_ALLOW: Record<TeamBusinessRole, readonly TeamCapability[]> = {
  operations: ["knowledge", "testImport"],
  engineering: ["knowledge", "runner"],
  product: ["knowledge"],
  member: [],
};

const PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";

export function generateStrongPassword(): string {
  let body = "";
  for (let i = 0; i < 8; i++) {
    body += PASSWORD_ALPHABET[randomInt(0, PASSWORD_ALPHABET.length)];
  }
  const suffix = randomBytes(2).toString("hex");
  return `Adk#${body}!${suffix}`;
}

export function generateProvisionUsername(
  role: TeamBusinessRole,
  existingUsernames: Set<string>,
): string {
  const prefix = ROLE_PREFIX[role];
  for (let attempt = 0; attempt < 20; attempt++) {
    const candidate = `${prefix}.u${randomInt(1000, 9999)}`;
    if (!existingUsernames.has(candidate)) return candidate;
  }
  return `${prefix}.${randomBytes(4).toString("hex")}`;
}

/**
 * Applies role-appropriate read/non-production baseline capabilities when an admin
 * directly provisions a member account. Never bypasses write approval gates.
 */
export async function applyProvisionRoleDefaults(
  team: TeamService,
  ownerActor: TeamActor,
  memberId: string,
  role: TeamBusinessRole,
): Promise<void> {
  const first = await team.detail(ownerActor);
  await team.changeAccess(ownerActor, {
    kind: "role",
    revision: first.room.access?.revision ?? 0,
    memberId,
    role,
  });
  for (const capability of ROLE_DEFAULT_ALLOW[role]) {
    const current = await team.detail(ownerActor);
    await team.changeAccess(ownerActor, {
      kind: "grant",
      revision: current.room.access?.revision ?? 0,
      role,
      capability,
      grant: "allow",
    });
  }
}

export async function revokeSessionsForAccount(
  sessionsStore: AsyncDocumentRepository<TeamAccountSessionRecord> | undefined,
  sessionsMem: Map<string, TeamAccountSessionRecord>,
  accountId: string,
): Promise<void> {
  if (sessionsStore) {
    const all = await sessionsStore.list();
    for (const item of all) {
      if (item.accountId === accountId) await sessionsStore.delete(item.id);
    }
    return;
  }
  for (const [key, item] of sessionsMem.entries()) {
    if (item.accountId === accountId) sessionsMem.delete(key);
  }
}
