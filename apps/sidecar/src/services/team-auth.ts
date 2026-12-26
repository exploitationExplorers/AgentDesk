import { randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import {
  AppError,
  ErrorCode,
  TeamAccountLoginInput,
  TeamPortalInput,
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
} from "./team-auth-provision";

import {
  memberships,
  type TeamAccountRecord,
  type TeamAccountSessionRecord,
} from "./team-account-sessions";
export type { TeamAccountRecord, TeamAccountSessionRecord } from "./team-account-sessions";

const scryptAsync = promisify(scrypt);
const KEY_LENGTH = 64;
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
  private readonly grants;
  constructor(
    private readonly team: TeamService,
    private readonly accountsStore: AsyncDocumentRepository<TeamAccountRecord> = team
      .accountSessions.accounts,
    private readonly sessionsStore: AsyncDocumentRepository<TeamAccountSessionRecord> = team
      .accountSessions.sessions,
  ) {
    this.grants = team.accountSessions;
  }

  private profileOf(account: TeamAccountRecord): TeamAccountProfile {
    return {
      id: account.id,
      username: account.username,
      displayName: account.displayName,
      createdAt: account.createdAt,
    };
  }

  async enter(raw: unknown, signal?: AbortSignal) {
    const input = TeamPortalInput.parse(raw);
    if (input.mode === "login")
      return this.login({ username: input.username, password: input.password });
    if (input.mode === "invite") return this.register(input);
    const commit = await this.team.projectSetup.prepareGrant(
      { code: input.code, project: { ...input.project, ownerName: input.displayName } },
      signal,
    );
    return this.enroll(input, commit);
  }

  async register(
    raw: unknown,
    options: { adminAuthorized?: boolean } = {},
  ): Promise<TeamAccountAuthResult> {
    const input = TeamAccountRegisterInput.parse(raw);
    if (input.mode === "create") {
      if (!options.adminAuthorized)
        throw new AppError(ErrorCode.Unauthorized, "需要团队服务管理员授权");
      return this.enroll(input, () =>
        this.team.create({ ...input.project, ownerName: input.displayName }),
      );
    }
    return this.enroll(input, () =>
      this.team.join({ code: input.inviteCode, name: input.displayName }),
    );
  }

  private async enroll(
    input: { username: string; password: string; displayName: string },
    create: () => Promise<TeamSession>,
  ) {
    const passwordSalt = randomBytes(16).toString("hex");
    const passwordHash = await hashPassword(input.password, passwordSalt);
    return this.grants.write(async () => {
      if ((await this.accountsStore.list()).some((item) => item.username === input.username))
        throw new AppError(ErrorCode.Conflict, "TEAM_ACCOUNT_EXISTS");
      const member = await this.grants.bind(await create());
      const account: TeamAccountRecord = {
        id: randomUUID(),
        username: input.username,
        displayName: input.displayName,
        passwordSalt,
        passwordHash,
        createdAt: new Date().toISOString(),
        memberships: [member],
      };
      await this.accountsStore.put(account);
      return {
        account: this.profileOf(account),
        ...(await this.grants.issue(account, this.sessionsStore)),
      };
    });
  }

  async login(raw: unknown): Promise<TeamAccountAuthResult> {
    const input = TeamAccountLoginInput.parse(raw);
    const found = (await this.accountsStore.list()).find((a) => a.username === input.username);
    const candidate = await hashPassword(
      input.password,
      found?.passwordSalt ?? randomBytes(16).toString("hex"),
    );
    return this.grants.write(async () => {
      const account = found && (await this.accountsStore.get(found.id));
      if (!account || !safeHexEqual(candidate, account.passwordHash))
        throw new AppError(ErrorCode.Unauthorized, "TEAM_INVALID_CREDENTIALS");
      await this.grants.migrate(account, this.accountsStore);
      return {
        account: this.profileOf(account),
        ...(await this.grants.issue(account, this.sessionsStore)),
      };
    });
  }

  async me(raw: string) {
    return this.grants.write(async () => {
      const { account, sessions } = await this.grants.restore(
        raw,
        this.accountsStore,
        this.sessionsStore,
      );
      return { account: this.profileOf(account), sessions };
    });
  }
  async logout(raw: string) {
    return this.grants.write(() => this.grants.logout(raw, this.sessionsStore));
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
    const initialPassword = input.password ?? generateStrongPassword();
    const salt = randomBytes(16).toString("hex");
    const passwordHash = await hashPassword(initialPassword, salt);
    return this.grants.write(async () => {
      await this.assertRoomOwner(actor);
      const accounts = await this.accountsStore.list();
      const taken = new Set(accounts.map((item) => item.username));
      const username = input.username ?? generateProvisionUsername(input.role, taken);
      if (taken.has(username)) throw new AppError(ErrorCode.Conflict, "TEAM_ACCOUNT_EXISTS");
      const invite = await this.team.invite(actor);
      const joined = await this.team.join({ code: invite.code, name: input.displayName });
      await applyProvisionRoleDefaults(this.team, actor, joined.member.id, input.role);
      const latestDetail = await this.team.detail(actor);
      const member = latestDetail.members.find((item) => item.id === joined.member.id) ?? {
        ...joined.member,
        businessRole: input.role,
      };
      const account: TeamAccountRecord = {
        id: randomUUID(),
        username,
        displayName: input.displayName,
        passwordSalt: salt,
        passwordHash,
        createdAt: new Date().toISOString(),
        memberships: [await this.grants.bind(joined)],
      };
      await this.accountsStore.put(account);
      return {
        member,
        account: this.profileOf(account),
        username,
        initialPassword,
        role: input.role,
      };
    });
  }

  async listRoomAccounts(actor: TeamActor): Promise<TeamAccountRosterEntry[]> {
    const detail = await this.assertRoomOwner(actor);
    const byMember = new Map(detail.members.map((item) => [item.id, item]));
    const entries: TeamAccountRosterEntry[] = [];
    for (const account of await this.accountsStore.list()) {
      const roomSession = memberships(account).find((item) => item.roomId === detail.room.id);
      if (!roomSession) continue;
      const member = byMember.get(roomSession.memberId);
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
    await this.assertRoomOwner(actor);
    const input = TeamAccountResetPasswordInput.parse(raw);
    const initialPassword = input.password ?? generateStrongPassword();
    const salt = randomBytes(16).toString("hex");
    const hash = await hashPassword(initialPassword, salt);
    return this.grants.write(async () => {
      const detail = await this.assertRoomOwner(actor);
      const account = await this.accountsStore.get(input.accountId);
      const links = account && memberships(account);
      const target = links?.[0];
      if (
        !account ||
        links?.length !== 1 ||
        target?.roomId !== detail.room.id ||
        !detail.members.some((m) => m.id === target.memberId && !m.revoked && m.role === "member")
      ) {
        throw new AppError(ErrorCode.NotFound, "TEAM_ACCOUNT_NOT_FOUND");
      }
      await this.grants.migrate(account, this.accountsStore);
      await this.accountsStore.put({ ...account, passwordSalt: salt, passwordHash: hash });
      for (const session of await this.sessionsStore.list())
        if (session.accountId === account.id) await this.grants.remove(session, this.sessionsStore);
      return { accountId: account.id, username: account.username, initialPassword };
    });
  }
}
