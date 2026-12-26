import { createHash, createHmac, randomBytes } from "node:crypto";
import { AppError, ErrorCode, type TeamSession } from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { TeamCredential } from "./team-mobile-devices";
import type { RoomRecord } from "./team-room-record";

type Membership = { roomId: string; memberId: string };
export interface TeamAccountRecord {
  id: string;
  username: string;
  displayName: string;
  passwordSalt: string;
  passwordHash: string;
  createdAt: string;
  memberships?: Membership[];
  // Read only for migration of accounts created before scoped sign-in.
  sessions?: TeamSession[];
}
export interface TeamAccountSessionRecord {
  id: string;
  accountId: string;
  createdAt: string;
  expiresAt: number;
  credentialIds?: string[];
}

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const lifetime = 14 * 86400_000;
function expired(): never {
  throw new AppError(ErrorCode.Unauthorized, "TEAM_ACCOUNT_SESSION_EXPIRED");
}
export function memberships(account: TeamAccountRecord): Membership[] {
  return (
    account.memberships ??
    (account.sessions ?? []).map((s) => ({ roomId: s.room.id, memberId: s.member.id }))
  );
}

export class TeamAccountSessions {
  readonly accounts;
  readonly sessions;
  constructor(
    private readonly business: BusinessDatabase,
    private readonly rooms: AsyncDocumentRepository<RoomRecord>,
    private readonly credentials: AsyncDocumentRepository<TeamCredential>,
    documents: <T extends { id: string }>(name: string) => AsyncDocumentRepository<T>,
  ) {
    this.accounts = documents<TeamAccountRecord>("team_accounts");
    this.sessions = documents<TeamAccountSessionRecord>("team_account_sessions");
  }

  write<T>(action: () => Promise<T>) {
    return this.business.transaction(action).immediate();
  }

  async bind(session: TeamSession): Promise<Membership> {
    const id = digest(session.token);
    const original = await this.credentials.get(id);
    if (
      original &&
      (original.kind !== "human" ||
        original.roomId !== session.room.id ||
        original.memberId !== session.member.id)
    )
      expired();
    await this.credentials.delete(id);
    return { roomId: session.room.id, memberId: session.member.id };
  }

  async migrate(account: TeamAccountRecord, store: AsyncDocumentRepository<TeamAccountRecord>) {
    if (!account.sessions) return;
    account.memberships = memberships(account);
    for (const session of account.sessions) await this.bind(session);
    delete account.sessions;
    await store.put(account);
  }

  async issue(
    account: TeamAccountRecord,
    store: AsyncDocumentRepository<TeamAccountSessionRecord>,
  ) {
    const accountToken = randomBytes(32).toString("base64url");
    const entry: TeamAccountSessionRecord = {
      id: digest(accountToken),
      accountId: account.id,
      createdAt: new Date().toISOString(),
      expiresAt: Date.now() + lifetime,
      credentialIds: [],
    };
    const sessions = await this.projects(account, accountToken, entry, true);
    for (const old of await store.list())
      if (old.expiresAt <= Date.now()) await this.remove(old, store);
    await store.put(entry);
    return { accountToken, sessions };
  }

  private async projects(
    account: TeamAccountRecord,
    raw: string,
    entry: TeamAccountSessionRecord,
    issue: boolean,
  ) {
    const result: TeamSession[] = [];
    for (const { roomId, memberId } of memberships(account)) {
      const record = await this.rooms.get(roomId);
      const member = record?.members.find(
        (m) => m.id === memberId && m.roomId === roomId && !m.revoked,
      );
      if (!record || !member) continue;
      // Each login has independent project bearers. Restoration never recreates revoked grants.
      const token = createHmac("sha256", raw)
        .update(JSON.stringify(["team.project", roomId, memberId]))
        .digest("base64url");
      const id = digest(token);
      if (issue) {
        await this.credentials.put({
          id,
          roomId,
          memberId,
          kind: "human",
          expiresAt: entry.expiresAt,
        });
        entry.credentialIds?.push(id);
      } else {
        const credential = await this.credentials.get(id);
        if (
          !entry.credentialIds?.includes(id) ||
          credential?.kind !== "human" ||
          credential.expiresAt <= Date.now() ||
          credential.memberId !== memberId ||
          credential.roomId !== roomId
        )
          continue;
      }
      result.push({ token, member, room: record.room });
    }
    return result;
  }

  async restore(
    raw: string,
    accounts: AsyncDocumentRepository<TeamAccountRecord>,
    store: AsyncDocumentRepository<TeamAccountSessionRecord>,
  ) {
    const entry = await store.get(digest(raw));
    if (!entry?.credentialIds || entry.expiresAt <= Date.now()) expired();
    const account = await accounts.get(entry.accountId);
    if (!account) expired();
    return { account, sessions: await this.projects(account, raw, entry, false) };
  }

  async remove(
    entry: TeamAccountSessionRecord,
    store: AsyncDocumentRepository<TeamAccountSessionRecord>,
  ) {
    for (const id of entry.credentialIds ?? []) await this.credentials.delete(id);
    await store.delete(entry.id);
  }

  async logout(raw: string, store: AsyncDocumentRepository<TeamAccountSessionRecord>) {
    const entry = await store.get(digest(raw));
    if (entry) await this.remove(entry, store);
    return { ok: true as const };
  }
}
