import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  TeamChatCursorHeader,
  TeamChatListenerExpired,
  TeamChatReplyConflict,
  TeamChatRuleHeader,
  TeamChatWorkflowHeader,
  TeamChatKnowledgeHeader,
} from "@agentdesk/shared";
import { z } from "zod";
import { cliTranslation } from "../i18n/i18n.js";

const Connection = z.strictObject({
  server: z.string(),
  token: z.string().min(32),
  roomId: z.string(),
  memberId: z.string(),
  connectionId: z.uuid().optional(),
});
export type TeamConnection = z.infer<typeof Connection>;
export function teamOrigin(value: string) {
  const url = new URL(value);
  if (
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw new Error(cliTranslation("team-command").catalog.invalidOrigin);
  return url.origin;
}
export class TeamRequestError extends Error {
  constructor(
    readonly status: number,
    readonly replyConflict?: TeamChatReplyConflict["error"]["message"],
  ) {
    super(cliTranslation("team-command").translate("requestFailed", { status }));
  }
}
export class TeamListenerExpiredError extends TeamRequestError {
  constructor() {
    super(409);
  }
}
export async function teamRequest<T>(
  server: string,
  token: string | undefined,
  path: string,
  data?: unknown,
  signal?: AbortSignal,
  cursor = false,
): Promise<T> {
  const timeout = AbortSignal.timeout(15_000);
  const response = await fetch(`${teamOrigin(server)}/team-api/v1${path}`, {
    method: data === undefined ? "GET" : "POST",
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      ...(path === "/chat/inbox" && {
        ...(cursor && { [TeamChatCursorHeader]: "1" }),
        [TeamChatRuleHeader]: "1",
        [TeamChatWorkflowHeader]: "1",
        [TeamChatKnowledgeHeader]: "1",
      }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (response.status === 409 && ["/chat/inbox", "/chat/progress", "/chat/reply"].includes(path)) {
    // Never put arbitrary upstream diagnostics into errors or MCP transcripts.
    // A dropped body is a transport failure, not a confirmed permanent conflict.
    const body: unknown = await response.json().catch((error: unknown) => {
      if (error instanceof SyntaxError) return undefined;
      throw error;
    });
    if (TeamChatListenerExpired.safeParse(body).success) throw new TeamListenerExpiredError();
    const conflict = path === "/chat/reply" ? TeamChatReplyConflict.safeParse(body) : undefined;
    throw new TeamRequestError(409, conflict?.data?.error.message);
  }
  if (!response.ok) throw new TeamRequestError(response.status);
  return (await response.json()) as T;
}
export function saveTeamConnection(home: string, value: TeamConnection) {
  Connection.parse(value);
  teamOrigin(value.server);
  const directory = join(home, "team");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (lstatSync(directory).isSymbolicLink())
    throw new Error(cliTranslation("team-command").catalog.symlinkCredentialDirectory);
  if (process.platform === "win32") {
    const sid = execFileSync("whoami.exe", ["/user", "/fo", "csv", "/nh"], {
      encoding: "utf8",
      windowsHide: true,
    }).match(/S-1-5-[0-9-]+/)?.[0];
    if (!sid) throw new Error(cliTranslation("team-command").catalog.windowsIdentityRequired);
    execFileSync("icacls.exe", [directory, "/inheritance:r", "/grant:r", `*${sid}:(OI)(CI)F`], {
      windowsHide: true,
      stdio: "pipe",
    });
  } else chmodSync(directory, 0o700);
  const temporary = join(directory, `${randomUUID()}.tmp`);
  writeFileSync(temporary, JSON.stringify(value), { flag: "wx", mode: 0o600 });
  renameSync(temporary, join(directory, "connection.json"));
}
export function readTeamConnection(home: string): TeamConnection {
  const directory = join(home, "team");
  const file = join(directory, "connection.json");
  if (!existsSync(file)) throw new Error(cliTranslation("team-command").catalog.pairFirst);
  if (lstatSync(file).isSymbolicLink() || lstatSync(directory).isSymbolicLink())
    throw new Error(cliTranslation("team-command").catalog.symlinkCredentials);
  const value = Connection.parse(JSON.parse(readFileSync(file, "utf8")));
  teamOrigin(value.server);
  return value;
}
