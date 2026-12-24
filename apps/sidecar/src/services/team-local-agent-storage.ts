import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { TeamLocalManagedAgent, type TeamLocalChatPreset } from "@agentdesk/shared";
import { validateTeamServerOrigin } from "./team-local-agent-launcher";

const roomKey = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const Connection = z.strictObject({
  roomId: roomKey,
  memberId: z.string().min(1).max(128),
  connectionId: z.uuid(),
  server: z.string().max(500),
  token: z.string().min(32).max(512),
});
const Metadata = TeamLocalManagedAgent.pick({
  roomId: true,
  memberId: true,
  connectionId: true,
  preset: true,
  timeouts: true,
  name: true,
  startedAt: true,
  disconnectRequired: true,
})
  .required({ preset: true })
  .strict();
export interface LocalAgentHome {
  info: TeamLocalManagedAgent;
  server: string;
}

function directory(path: string, create = false) {
  if (create && !lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path, { mode: 0o700 });
  const stat = lstatSync(path);
  if (!stat.isDirectory() || (process.platform !== "win32" && stat.mode & 0o077))
    throw new Error("TEAM_UNSAFE_HOME");
  return path;
}

function readPrivate(path: string) {
  const stat = lstatSync(path);
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    stat.size > 8192 ||
    (process.platform !== "win32" && stat.mode & 0o077)
  )
    throw new Error("TEAM_UNSAFE_FILE");
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const actual = fstatSync(fd);
    if (stat.dev !== actual.dev || stat.ino !== actual.ino) throw new Error("TEAM_FILE_CHANGED");
    return JSON.parse(readFileSync(fd, "utf8")) as unknown;
  } finally {
    closeSync(fd);
  }
}

function writePrivate(dir: string, file: string, data: unknown) {
  const tmp = join(dir, randomUUID() + ".tmp");
  writeFileSync(tmp, JSON.stringify(data), { flag: "wx", mode: 0o600 });
  renameSync(tmp, join(dir, file));
}

export class LocalAgentStorage {
  private readonly root: string;
  constructor(private readonly base: string) {
    this.root = join(base, "team-local-agents");
  }

  private room(roomId: string, create = false) {
    if (create) mkdirSync(this.base, { recursive: true, mode: 0o700 });
    if (!lstatSync(this.base).isDirectory()) throw new Error("TEAM_UNSAFE_ROOT");
    directory(this.root, create);
    return directory(join(this.root, roomKey.parse(roomId)), create);
  }

  private read(roomId: string, id: string) {
    const path = directory(join(this.room(roomId), z.uuid().parse(id)));
    const team = directory(join(path, "team"));
    const file = join(team, "connection.json");
    const value = Connection.parse(readPrivate(file));
    if (value.roomId !== roomId || value.connectionId !== id) throw new Error("TEAM_SCOPE");
    const server = validateTeamServerOrigin(value.server);
    const meta = join(path, "managed.json");
    const data = lstatSync(meta, { throwIfNoEntry: false })
      ? Metadata.parse(readPrivate(meta))
      : undefined;
    if (
      data &&
      (data.roomId !== roomId || data.connectionId !== id || data.memberId !== value.memberId)
    )
      throw new Error("TEAM_SCOPE");
    const info: TeamLocalManagedAgent = {
      roomId,
      memberId: value.memberId,
      connectionId: id,
      name: id,
      startedAt: lstatSync(file).mtime.toISOString(),
      ...data,
      status: "stopped",
    };
    return { path, server, info };
  }

  recover(): LocalAgentHome[] {
    const found = new Map<string, LocalAgentHome>();
    const duplicates = new Set<string>();
    try {
      if (!lstatSync(this.base).isDirectory()) return [];
      for (const room of readdirSync(directory(this.root))) {
        try {
          for (const id of readdirSync(this.room(room))) {
            try {
              const { server, info } = this.read(room, id);
              if (found.has(id)) duplicates.add(id);
              found.set(id, { server, info });
            } catch {
              /* Skip untrusted or incomplete records independently. */
            }
          }
        } catch {
          /* No traversal through linked room directories. */
        }
      }
    } catch {
      return [];
    }
    return [...found.values()].filter(({ info }) => !duplicates.has(info.connectionId));
  }

  create({ server, info }: LocalAgentHome, token: string) {
    const { roomId, memberId, connectionId } = info;
    const value = Connection.parse({ roomId, memberId, connectionId, server, token });
    const path = join(this.room(roomId, true), connectionId);
    mkdirSync(path, { mode: 0o700 });
    const team = directory(join(directory(path), "team"), true);
    writePrivate(
      path,
      "managed.json",
      Metadata.parse({ ...this.metadata(info), disconnectRequired: true }),
    );
    writePrivate(team, "connection.json", value);
  }

  private metadata(info: TeamLocalManagedAgent) {
    const { roomId, memberId, connectionId, preset, name, startedAt, disconnectRequired } = info;
    return {
      roomId,
      memberId,
      connectionId,
      preset,
      name,
      startedAt,
      disconnectRequired,
      timeouts: info.timeouts,
    };
  }

  check({ info, server }: LocalAgentHome) {
    const record = this.read(info.roomId, info.connectionId);
    if (
      record.server !== server ||
      record.info.memberId !== info.memberId ||
      (record.info.preset && record.info.preset !== info.preset)
    )
      throw new Error("TEAM_SCOPE");
    return record.path;
  }

  update(entry: LocalAgentHome, preset: TeamLocalChatPreset, disconnectRequired?: boolean) {
    writePrivate(
      this.check(entry),
      "managed.json",
      Metadata.parse({
        ...this.metadata(entry.info),
        preset,
        disconnectRequired,
      }),
    );
  }

  remove(entry: LocalAgentHome) {
    const path = this.check(entry);
    const team = directory(join(path, "team"));
    // Never recursively remove unrecognized files or traverse an unexpected subtree.
    if (
      readdirSync(path).some((name) => !["team", "managed.json"].includes(name)) ||
      readdirSync(team).some((name) => name !== "connection.json")
    )
      throw new Error("TEAM_UNSAFE_HOME");
    const meta = join(path, "managed.json");
    if (lstatSync(meta, { throwIfNoEntry: false })) unlinkSync(meta);
    unlinkSync(join(team, "connection.json"));
    rmdirSync(team);
    rmdirSync(path);
  }
}
