import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  AppError,
  ErrorCode,
  TeamProjectSetupInput,
  TeamRevision,
  TeamRoomCreationInput,
  TeamRoomSetupInput,
  type TeamMember,
  type TeamRoom,
  type TeamSession,
} from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import { fetchPublicSource } from "./public-fetch";
import { issueTeamCredential } from "./team-credential";
import type { TeamCredential } from "./team-mobile-devices";
import { bindTeamRepository } from "./team-repositories";
import type { RoomRecord } from "./team-room-record";

const SETUP_TTL_MS = 30 * 60_000;
const GitHubHead = z.tuple([z.object({ sha: TeamRevision })]);

export interface ProjectSetupGrant {
  id: string;
  expiresAt: number;
  configurePlanner?: boolean;
}

export class TeamProjectSetup {
  constructor(
    private readonly business: BusinessDatabase,
    private readonly rooms: AsyncDocumentRepository<RoomRecord>,
    private readonly credentials: AsyncDocumentRepository<TeamCredential>,
    private readonly grants: AsyncDocumentRepository<ProjectSetupGrant>,
  ) {}

  issue(options: { configurePlanner?: boolean } = {}) {
    return this.business
      .transaction(async () => {
        for (const grant of await this.grants.list()) {
          if (grant.expiresAt <= Date.now()) await this.grants.delete(grant.id);
        }
        const code = randomBytes(32).toString("base64url");
        const expiresAt = Date.now() + SETUP_TTL_MS;
        await this.grants.put({ id: setupCodeDigest(code), expiresAt, ...options });
        return { code, expiresAt: new Date(expiresAt).toISOString() };
      })
      .immediate();
  }

  async createWithGrant(raw: unknown, signal?: AbortSignal): Promise<TeamSession> {
    const commit = await this.prepareGrant(raw, signal);
    return this.business.transaction(commit).immediate();
  }

  // Resolve remote metadata before acquiring the account and project write transaction.
  async prepareGrant(raw: unknown, signal?: AbortSignal) {
    const { code, project } = TeamProjectSetupInput.parse(raw);
    await this.requireActive(code);
    const input = await resolveCreationInput(project, signal);
    return async () => {
      signal?.throwIfAborted();
      const grant = await this.requireActive(code);
      await this.grants.delete(grant.id);
      return this.saveRoom(input);
    };
  }

  async create(raw: unknown, signal?: AbortSignal): Promise<TeamSession> {
    const input = await resolveCreationInput(raw, signal);
    return this.business
      .transaction(() => {
        signal?.throwIfAborted();
        return this.saveRoom(input);
      })
      .immediate();
  }

  async findActiveGrant(code: string): Promise<ProjectSetupGrant | undefined> {
    if (!code.trim()) return undefined;
    const grant = await this.grants.get(setupCodeDigest(code));
    return grant && grant.expiresAt > Date.now() ? grant : undefined;
  }

  private async requireActive(code: string) {
    const grant = await this.findActiveGrant(code);
    if (!grant) {
      throw new AppError(ErrorCode.Unauthorized, "TEAM_PROJECT_SETUP_EXPIRED");
    }
    return grant;
  }

  private async saveRoom(input: TeamRoomCreationInput): Promise<TeamSession> {
    const roomId = randomUUID();
    const memberId = randomUUID();
    const { ownerName, additionalRepositories, ...data } = input;
    const room: TeamRoom = {
      ...data,
      id: roomId,
      ownerId: memberId,
      createdAt: new Date().toISOString(),
    };
    for (const repository of additionalRepositories ?? []) bindTeamRepository(room, repository);
    const member: TeamMember = {
      id: memberId,
      roomId,
      name: ownerName,
      role: "owner",
      revoked: false,
    };
    await this.rooms.put({
      id: roomId,
      room,
      members: [member],
      messages: [],
      tasks: [],
      receipts: {},
    });
    const { code: token } = await issueTeamCredential(this.credentials, "human", roomId, memberId);
    return { token, member, room };
  }
}

function setupCodeDigest(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

async function resolveCreationInput(raw: unknown, signal?: AbortSignal) {
  const input = TeamRoomSetupInput.parse(raw);
  if (input.repository && !input.baseRevision)
    input.baseRevision = await resolveTeamRepositoryHead(input.repository, signal);
  return TeamRoomCreationInput.parse(input);
}

async function resolveTeamRepositoryHead(
  repository: string,
  signal?: AbortSignal,
): Promise<string> {
  const url = new URL(repository);
  const [, owner, repo] = /^\/([a-z0-9._-]+)\/([a-z0-9_.-]+)\/?$/i.exec(url.pathname) ?? [];
  const name = repo?.replace(/\.git$/i, "");
  const isGitHub = url.host === "github.com";
  const isGitee = url.host === "gitee.com";
  if ((!isGitHub && !isGitee) || !owner || !name || name === "." || name === "..")
    throw new AppError(ErrorCode.BadRequest, "TEAM_REPOSITORY_LOOKUP_UNSUPPORTED");

  const endpoint = isGitHub
    ? `https://api.github.com/repos/${owner}/${name}/commits?per_page=1`
    : `https://gitee.com/api/v5/repos/${owner}/${name}/commits?per_page=1`;
  try {
    const response = await fetchPublicSource(endpoint, {
      headers: { Accept: isGitHub ? "application/vnd.github+json" : "application/json" },
      timeoutMs: 8_000,
      maxBytes: 512 * 1024,
      maxRedirects: 0,
      signal,
    });
    if (response.status === 200) return GitHubHead.parse(JSON.parse(response.text))[0].sha;
  } catch {
    signal?.throwIfAborted();
  }
  throw new AppError(ErrorCode.IntegrationFailed, "TEAM_REPOSITORY_LOOKUP_FAILED");
}
