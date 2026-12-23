import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, unlink } from "node:fs/promises";
import { createServer, request, type IncomingMessage } from "node:http";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { AppError, InboxPage, InboxRequest } from "@agentdesk/shared";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const project = createHash("sha256").update(root).digest("hex").slice(0, 12);
const directory = join(tmpdir(), `ad-duo-${project}`);
const socketPath = join(directory, "inbox.sock");
const webPort = 1436;
const origin = `http://127.0.0.1:${webPort}`;

async function receive(incoming: IncomingMessage, limit: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of incoming) {
    if (!Buffer.isBuffer(chunk) || (length += chunk.length) > limit)
      throw new Error("INBOX_INVALID_PAYLOAD");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

// Only reclaim an abandoned socket owned by this user. Never unlink a regular file,
// a symlink, or a live instance, even when a second start races the first.
async function checkSocket(starting: boolean) {
  const stat = await lstat(socketPath).catch((error: unknown) => {
    if (starting && error instanceof Error && "code" in error && error.code === "ENOENT") return;
    throw error;
  });
  if (!stat) return;
  if (!stat.isSocket() || stat.uid !== process.getuid?.()) throw new Error("INBOX_PATH_UNSAFE");
  if (!starting) return;
  const stale = await new Promise<boolean>((resolve) => {
    const socket = createConnection(socketPath);
    socket.setTimeout(1500);
    socket.once("connect", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("error", (error) => resolve("code" in error && error.code === "ECONNREFUSED"));
  });
  if (!stale || (await lstat(socketPath)).ino !== stat.ino)
    throw new Error("INBOX_ALREADY_RUNNING");
  await unlink(socketPath);
}

async function start() {
  process.env.AGENTDESK_DISABLE_MESH = "1";
  const { loadConfig } = await import("../src/config");
  const { startSidecar } = await import("../src/runtime");
  const { CollaborationInbox } = await import("../src/services/collaboration-inbox");
  const { sqliteDocuments } = await import("../src/services/storage/async-documents");
  const token = randomUUID();
  const config = loadConfig({
    AGENTDESK_PORT: "0",
    AGENTDESK_TOKEN: token,
    AGENTDESK_DATA_DIR: join(directory, "data"),
  });
  const runtime = await startSidecar({ ...config, allowedOrigins: [origin] }, { schedule: false });
  const { business, dbHandle, collaboration } = runtime.container;
  await collaboration.ready;
  const inbox = new CollaborationInbox(
    business,
    sqliteDocuments(dbHandle.db, "collaboration_rooms"),
    sqliteDocuments(dbHandle.db, "collaboration_members"),
    sqliteDocuments(dbHandle.db, "collaboration_messages"),
  );
  const room = await inbox.open(
    "AgentDesk · Gemini × Codex",
    "Gemini · UI / UX · Codex · API / QA",
  );
  const server = createServer(async (incoming, response) => {
    try {
      if (incoming.method !== "POST" || incoming.url !== "/inbox") throw new Error("INBOX_REQUEST");
      const page = await inbox.handle(await receive(incoming, 64000));
      response.end(JSON.stringify(page));
    } catch (error) {
      response.statusCode = 400;
      response.end(
        JSON.stringify({
          error: error instanceof AppError ? error.message : "INBOX_INVALID_REQUEST",
        }),
      );
    }
  });
  server.requestTimeout = 5000;
  server.maxConnections = 8;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, resolve);
  });
  // The token only exists for this isolated development instance; never print it in the invite.
  const ui = spawn(
    "pnpm",
    [
      "--filter",
      "@agentdesk/desktop",
      "exec",
      "vp",
      "dev",
      "--host",
      "127.0.0.1",
      "--port",
      String(webPort),
      "--strictPort",
    ],
    {
      cwd: root,
      stdio: "inherit",
      env: {
        ...process.env,
        VITE_SIDECAR_URL: `http://127.0.0.1:${runtime.port}`,
        VITE_SIDECAR_TOKEN: token,
      },
    },
  );
  console.info(`${origin}/#/collaboration?room=${room.id}`);
  let closing = false;
  async function stop(status: number) {
    if (closing) return;
    closing = true;
    server.close();
    ui.kill();
    await runtime.close();
    process.exit(status);
  }
  ui.once("exit", (code) => void stop(code ?? 1));
  ui.once("error", () => void stop(1));
  process.once("SIGTERM", () => void stop(0));
  process.once("SIGINT", () => void stop(0));
}

function exchange(input: InboxRequest): Promise<InboxPage> {
  return new Promise((resolve, reject) => {
    const outgoing = request(
      { socketPath, path: "/inbox", method: "POST", signal: AbortSignal.timeout(5000) },
      (response) => {
        void receive(response, 2000000)
          .then((payload) => {
            if (response.statusCode !== 200) {
              const code =
                payload && typeof payload === "object" && "error" in payload
                  ? payload.error
                  : undefined;
              throw new Error(
                typeof code === "string" && /^INBOX_[A-Z_]+$/.test(code)
                  ? code
                  : "INBOX_INVALID_RESPONSE",
              );
            }
            resolve(InboxPage.parse(payload));
          })
          .catch(reject);
      },
    );
    outgoing.on("error", reject);
    outgoing.end(JSON.stringify(input));
  });
}

async function main() {
  if (process.platform === "win32") throw new Error("This local inbox requires a Unix socket.");
  const [seat, action, index, text] = process.argv.slice(2);
  if (seat === "start") await mkdir(directory, { mode: 0o700, recursive: true });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0)
    throw new Error("INBOX_DIRECTORY_PERMISSIONS");
  await checkSocket(seat === "start");
  if (seat === "start") return start();
  const input = InboxRequest.parse(
    action === "reply"
      ? { seat, action, to: Number(index), content: text }
      : { seat, action: action === "wait" ? "pending" : action, after: Number(index ?? 0) },
  );
  const until = Date.now() + 45000;
  for (;;) {
    const page = await exchange(input);
    if (action !== "wait" || page.messages.length || Date.now() > until) {
      process.stdout.write(`${JSON.stringify(page)}\n`);
      return;
    }
    await pause(1000);
  }
}
main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "INBOX_ERROR";
  if (/ENOENT|ECONNREFUSED/.test(message)) console.error("Start the inbox with pnpm duo start.");
  else if (/^INBOX_[A-Z_]+$/.test(message)) console.error(message);
  else if (error instanceof Error && error.name === "ZodError")
    console.error(
      "Usage: pnpm duo <codex|gemini> <read|pending|wait> [after] or reply <seq> <text>",
    );
  else
    console.error(
      "INBOX_UNAVAILABLE",
      error instanceof Error &&
        "code" in error &&
        typeof error.code === "string" &&
        /^[A-Z_]+$/.test(error.code)
        ? error.code
        : "",
    );
  process.exit(1);
});
