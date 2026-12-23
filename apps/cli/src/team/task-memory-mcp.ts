import { mkdtemp, rmdir } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import { once } from "node:events";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { cliTranslation } from "../i18n/i18n.js";
import type { ReadTaskMemory } from "./task-memory.js";

// Keep the transport helper independent of the working tree, shell and installed CLI path.
const relay = `
const socket = require('node:net').connect(process.argv[1]);
socket.on('error', () => process.exit(1));
socket.on('close', () => process.stdin.destroy());
process.stdout.on('error', () => socket.destroy());
process.stdin.pipe(socket).pipe(process.stdout);
`;

function serveMemory(
  socket: Socket,
  read: ReadTaskMemory,
  lifetime: AbortSignal,
  connected: Set<Socket>,
) {
  const { catalog } = cliTranslation("team-command");
  const server = new McpServer({ name: "agentdesk_memory", version: "1.0.0" });
  const disconnected = new AbortController();
  let ready = false;
  server.server.oninitialized = () => {
    ready = true;
    connected.add(socket);
  };
  server.registerTool(
    "read_task_memory",
    {
      description: catalog.memoryToolDescription,
      inputSchema: z.strictObject({}),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (_input, extra) => {
      const signal = AbortSignal.any([lifetime, disconnected.signal, extra.signal]);
      const error = {
        isError: true,
        content: [{ type: "text" as const, text: catalog.memoryUnavailable }],
      };
      if (!ready || signal.aborted) return error;
      try {
        const snapshot = await read(signal);
        if (signal.aborted) return error;
        return { content: [{ type: "text", text: JSON.stringify(snapshot) }] };
      } catch {
        // Avoid forwarding upstream errors, pairing data or rejected payloads to the model.
        return error;
      }
    },
  );
  socket.on("error", () => socket.destroy());
  socket.once("close", () => {
    connected.delete(socket);
    disconnected.abort();
    void server.close();
  });
  server.server.onclose = () => socket.destroy();
  const transport = new StdioServerTransport(socket, socket, { maxBufferSize: 65536 });
  void server.connect(transport).catch(() => socket.destroy());
}

export async function startTaskMemoryMcp(read: ReadTaskMemory, signal: AbortSignal) {
  signal.throwIfAborted();
  // mkdtemp creates a private 0700 directory. A short path also fits macOS's socket path limit.
  const directory = await mkdtemp("/tmp/agentdesk-mcp-");
  const path = join(directory, "memory.sock");
  const sockets = new Set<Socket>();
  const connected = new Set<Socket>();
  const scope = new AbortController();
  const lifetime = AbortSignal.any([signal, scope.signal]);
  let reading = false;
  const listener = createServer((socket) => {
    if (lifetime.aborted) return socket.destroy();
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    serveMemory(
      socket,
      async (request) => {
        if (reading) throw new Error("TEAM_MEMORY_BUSY");
        reading = true;
        try {
          return await read(request);
        } finally {
          reading = false;
        }
      },
      lifetime,
      connected,
    );
  });
  listener.maxConnections = 4;
  let closing: Promise<void> | undefined;
  const close = () =>
    (closing ??= (async () => {
      signal.removeEventListener("abort", stop);
      scope.abort();
      for (const socket of sockets) socket.destroy();
      if (listener.listening) await new Promise<void>((resolve) => listener.close(() => resolve()));
      await rmdir(directory);
    })());
  const stop = () => {
    void close().catch(() => undefined);
  };
  try {
    listener.listen(path);
    await once(listener, "listening");
    listener.on("error", stop);
    signal.throwIfAborted();
    signal.addEventListener("abort", stop, { once: true });
    return {
      close,
      connected: () => !lifetime.aborted && connected.size > 0,
      command: process.execPath,
      args: ["--input-type=commonjs", "-e", relay, path],
    };
  } catch (error) {
    await close();
    throw error;
  }
}

export function memoryMcpArguments(
  executor: "codex" | "claude",
  { command, args }: { command: string; args: string[] },
) {
  const config = { command, args };
  if (executor === "claude")
    return ["--mcp-config", JSON.stringify({ mcpServers: { agentdesk_memory: config } })];
  return [
    "-c",
    `mcp_servers.agentdesk_memory.command=${JSON.stringify(command)}`,
    "-c",
    `mcp_servers.agentdesk_memory.args=${JSON.stringify(args)}`,
  ];
}
