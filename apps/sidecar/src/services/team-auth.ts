import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import {
  AppError,
  ErrorCode,
  TeamAccountLoginInput,
  TeamAccountProvisionInput,
  TeamAccountRegisterInput,
  TeamAccountResetPasswordInput,
  type TeamAccountAuthResult,
  type TeamAccountProfile,
  type TeamAccountProvisionResult,
  type TeamAccountResetPasswordResult,
  type TeamAccountRosterEntry,
  type TeamSession,
} from "@agentdesk/shared";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { TeamActor, TeamService } from "./team";
import {
  applyProvisionRoleDefaults,
  generateProvisionUsername,
  generateStrongPassword,
  revokeSessionsForAccount,
} from "./team-auth-provision";

const scryptAsync = promisify(scrypt);
const KEY_LENGTH = 64;
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export interface TeamAccountRecord {
  id: string;
  username: string;
  displayName: string;
  passwordSalt: string;
  passwordHash: string;
  createdAt: string;
  sessions: TeamSession[];
}

export interface TeamAccountSessionRecord {
  id: string;
  accountId: string;
  createdAt: string;
  expiresAt: number;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const derived = (await scryptAsync(password, salt, KEY_LENGTH)) as Buffer;
  return derived.toString("hex");
}

function safeHexEqual(leftHex: string, rightHex: string): boolean {
  const left = Buffer.from(leftHex, "hex");
  const right = Buffer.from(rightHex, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

export class TeamAuthService {
  private readonly accountsMem = new Map<string, TeamAccountRecord>();
  private readonly sessionsMem = new Map<string, TeamAccountSessionRecord>();

  constructor(
    private readonly team: TeamService,
    private readonly accountsStore?: AsyncDocumentRepository<TeamAccountRecord>,
    private readonly sessionsStore?: AsyncDocumentRepository<TeamAccountSessionRecord>,
  ) {}

  private async listAccounts(): Promise<TeamAccountRecord[]> {
    return this.accountsStore ? this.accountsStore.list() : [...this.accountsMem.values()];
  }

  private async getAccount(id: string): Promise<TeamAccountRecord | undefined> {
    return this.accountsStore ? this.accountsStore.get(id) : this.accountsMem.get(id);
  }

  private async saveAccount(record: TeamAccountRecord): Promise<void> {
    if (this.accountsStore) {
      await this.accountsStore.put(record);
      return;
    }
    this.accountsMem.set(record.id, record);
  }

  private async saveSession(record: TeamAccountSessionRecord): Promise<void> {
    if (this.sessionsStore) {
      await this.sessionsStore.put(record);
      return;
    }
    this.sessionsMem.set(record.id, record);
  }

  private async getSession(id: string): Promise<TeamAccountSessionRecord | undefined> {
    return this.sessionsStore ? this.sessionsStore.get(id) : this.sessionsMem.get(id);
  }

  private async deleteSession(id: string): Promise<void> {
    if (this.sessionsStore) {
      await this.sessionsStore.delete(id);
      return;
    }
    this.sessionsMem.delete(id);
  }

  private profileOf(account: TeamAccountRecord): TeamAccountProfile {
    return {
      id: account.id,
      username: account.username,
      displayName: account.displayName,
      createdAt: account.createdAt,
    };
  }

  /** Revalidates every project membership so revoked members never regain access on login. */
  private async activeSessionsOf(account: TeamAccountRecord): Promise<TeamSession[]> {
    const valid: TeamSession[] = [];
    for (const session of account.sessions) {
      try {
        const actor = await this.team.authenticate(session.token);
        const detail = await this.team.detail(actor);
        valid.push({ token: session.token, member: detail.me, room: detail.room });
      } catch {
        // Member was revoked or credential expired; drop from active list.
      }
    }
    if (valid.length !== account.sessions.length) {
      account.sessions = valid;
      await this.saveAccount(account);
    }
    return valid;
  }

  private async issueAccountToken(accountId: string): Promise<string> {
    const rawToken = randomBytes(32).toString("base64url");
    const tokenHash = sha256(rawToken);
    await this.saveSession({
      id: tokenHash,
      accountId,
      createdAt: new Date().toISOString(),
      expiresAt: Date.now() + SESSION_TTL_MS,
    });
    return rawToken;
  }

  async register(
    raw: unknown,
    options: { adminAuthorized?: boolean } = {},
  ): Promise<TeamAccountAuthResult> {
    const input = TeamAccountRegisterInput.parse(raw);
    const existing = (await this.listAccounts()).find((item) => item.username === input.username);
    if (existing) {
      throw new AppError(ErrorCode.Conflict, "TEAM_ACCOUNT_EXISTS");
    }

    let projectSession: TeamSession;
    if (input.mode === "create") {
      if (!options.adminAuthorized) {
        throw new AppError(ErrorCode.Unauthorized, "需要团队服务管理员授权");
      }
      projectSession = await this.team.create({
        ...input.project,
        ownerName: input.displayName,
      });
    } else {
      projectSession = await this.team.join({
        code: input.inviteCode,
        name: input.displayName,
      });
    }

    const salt = randomBytes(16).toString("hex");
    const passwordHash = await hashPassword(input.password, salt);
    const account: TeamAccountRecord = {
      id: randomUUID(),
      username: input.username,
      displayName: input.displayName,
      passwordSalt: salt,
      passwordHash,
      createdAt: new Date().toISOString(),
      sessions: [projectSession],
    };
    await this.saveAccount(account);
    const accountToken = await this.issueAccountToken(account.id);
    return {
      accountToken,
      account: this.profileOf(account),
      sessions: [projectSession],
    };
  }

  async login(raw: unknown): Promise<TeamAccountAuthResult> {
    const input = TeamAccountLoginInput.parse(raw);
    const account = (await this.listAccounts()).find((item) => item.username === input.username);
    if (!account) {
      throw new AppError(ErrorCode.Unauthorized, "TEAM_INVALID_CREDENTIALS");
    }
    const candidate = await hashPassword(input.password, account.passwordSalt);
    if (!safeHexEqual(candidate, account.passwordHash)) {
      throw new AppError(ErrorCode.Unauthorized, "TEAM_INVALID_CREDENTIALS");
    }
    const sessions = await this.activeSessionsOf(account);
    const accountToken = await this.issueAccountToken(account.id);
    return {
      accountToken,
      account: this.profileOf(account),
      sessions,
    };
  }

  async me(
    accountToken: string,
  ): Promise<{ account: TeamAccountProfile; sessions: TeamSession[] }> {
    const session = await this.getSession(sha256(accountToken));
    if (!session || session.expiresAt <= Date.now()) {
      if (session) await this.deleteSession(session.id);
      throw new AppError(ErrorCode.Unauthorized, "TEAM_ACCOUNT_SESSION_EXPIRED");
    }
    const account = await this.getAccount(session.accountId);
    if (!account) {
      await this.deleteSession(session.id);
      throw new AppError(ErrorCode.Unauthorized, "TEAM_ACCOUNT_SESSION_EXPIRED");
    }
    const sessions = await this.activeSessionsOf(account);
    return { account: this.profileOf(account), sessions };
  }

  async logout(accountToken: string): Promise<{ ok: true }> {
    await this.deleteSession(sha256(accountToken));
    return { ok: true };
  }

  private async assertRoomOwner(actor: TeamActor) {
    if (actor.kind !== "human" || actor.deviceId) {
      throw new AppError(ErrorCode.Forbidden, "TEAM_OWNER_REQUIRED");
    }
    const detail = await this.team.detail(actor);
    if (detail.me.role !== "owner") {
      throw new AppError(ErrorCode.Forbidden, "TEAM_OWNER_REQUIRED");
    }
    return detail;
  }

  async provisionMember(actor: TeamActor, raw: unknown): Promise<TeamAccountProvisionResult> {
    await this.assertRoomOwner(actor);
    const input = TeamAccountProvisionInput.parse(raw);
    const accounts = await this.listAccounts();
    const taken = new Set(accounts.map((item) => item.username));
    const username = input.username ?? generateProvisionUsername(input.role, taken);
    if (taken.has(username)) throw new AppError(ErrorCode.Conflict, "TEAM_ACCOUNT_EXISTS");
    const initialPassword = input.password ?? generateStrongPassword();
    const invite = await this.team.invite(actor);
    const joined = await this.team.join({ code: invite.code, name: input.displayName });
    await applyProvisionRoleDefaults(this.team, actor, joined.member.id, input.role);
    const latestDetail = await this.team.detail(actor);
    const member = latestDetail.members.find((item) => item.id === joined.member.id) ?? {
      ...joined.member,
      businessRole: input.role,
    };
    const salt = randomBytes(16).toString("hex");
    const passwordHash = await hashPassword(initialPassword, salt);
    const account: TeamAccountRecord = {
      id: randomUUID(),
      username,
      displayName: input.displayName,
      passwordSalt: salt,
      passwordHash,
      createdAt: new Date().toISOString(),
      sessions: [{ token: joined.token, member, room: latestDetail.room }],
    };
    await this.saveAccount(account);
    return {
      member,
      account: this.profileOf(account),
      username,
      initialPassword,
      role: input.role,
    };
  }

  async listRoomAccounts(actor: TeamActor): Promise<TeamAccountRosterEntry[]> {
    const detail = await this.assertRoomOwner(actor);
    const byMember = new Map(detail.members.map((item) => [item.id, item]));
    const entries: TeamAccountRosterEntry[] = [];
    for (const account of await this.listAccounts()) {
      const roomSession = account.sessions.find((item) => item.room.id === detail.room.id);
      if (!roomSession) continue;
      const member = byMember.get(roomSession.member.id);
      if (!member) continue;
      entries.push({
        accountId: account.id,
        username: account.username,
        displayName: member.name,
        memberId: member.id,
        role: member.businessRole ?? "member",
        revoked: member.revoked,
        createdAt: account.createdAt,
      });
    }
    return entries;
  }

  async resetPassword(actor: TeamActor, raw: unknown): Promise<TeamAccountResetPasswordResult> {
    const detail = await this.assertRoomOwner(actor);
    const input = TeamAccountResetPasswordInput.parse(raw);
    const account = await this.getAccount(input.accountId);
    if (!account || !account.sessions.some((item) => item.room.id === detail.room.id)) {
      throw new AppError(ErrorCode.NotFound, "TEAM_ACCOUNT_NOT_FOUND");
    }
    const initialPassword = input.password ?? generateStrongPassword();
    const salt = randomBytes(16).toString("hex");
    account.passwordSalt = salt;
    account.passwordHash = await hashPassword(initialPassword, salt);
    await this.saveAccount(account);
    await revokeSessionsForAccount(this.sessionsStore, this.sessionsMem, account.id);
    return { accountId: account.id, username: account.username, initialPassword };
  }
}
