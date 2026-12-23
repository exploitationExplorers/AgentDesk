import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { stripVTControlCharacters } from "node:util";
import { z } from "zod";
import { cliTranslation } from "../i18n/i18n.js";

interface GeminiTaskSession {
  command: string;
  args: string[];
  cwd: string;
  prompt: string;
  signal: AbortSignal;
  confirm: (message: string) => Promise<boolean>;
  memory: { command: string; args: string[]; connected: () => boolean };
}

const messageSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string().optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.unknown().optional(),
});
const permissionSchema = z.object({
  sessionId: z.string(),
  toolCall: z.object({
    title: z.string().trim().min(1).max(500),
    rawInput: z.unknown().optional(),
  }),
  options: z.array(z.object({ optionId: z.string().min(1), kind: z.string() })),
});
const updateSchema = z.object({
  sessionId: z.string(),
  update: z.object({
    sessionUpdate: z.literal("agent_message_chunk"),
    content: z.object({ type: z.literal("text"), text: z.string() }),
  }),
});

async function permissionOutcome(
  input: unknown,
  sessionId: string,
  confirm: GeminiTaskSession["confirm"],
) {
  const request = permissionSchema.safeParse(input);
  const cancelled = { outcome: "cancelled" };
  if (!request.success || !sessionId || request.data.sessionId !== sessionId) return cancelled;
  const { toolCall, options } = request.data;
  const onceOnly = options.find((option) => option.kind === "allow_once");
  if (new Set(options.map((option) => option.optionId)).size !== options.length) return cancelled;
  const details = JSON.stringify(toolCall);
  // Do not ask for permission based on a truncated command or persist an agent's allow-always choice.
  if (!onceOnly || details.length > 6000 || /[\u202a-\u202e\u2066-\u2069]/u.test(details))
    return cancelled;
  const { translate } = cliTranslation("team-command");
  if (!(await confirm(translate("geminiPermission", { details })))) return cancelled;
  return { outcome: "selected", optionId: onceOnly.optionId };
}

async function* readMessages(child: ChildProcessWithoutNullStreams) {
  let buffer = "";
  child.stdout.setEncoding("utf8");
  for await (const chunk of child.stdout) {
    buffer += String(chunk);
    let end: number;
    while ((end = buffer.indexOf("\n")) !== -1) {
      if (end > 1_048_576) throw new Error("ACP_FRAME_LIMIT");
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (line) yield messageSchema.parse(JSON.parse(line));
    }
    if (buffer.length > 1_048_576) throw new Error("ACP_FRAME_LIMIT");
  }
}

async function runPrompt(child: ChildProcessWithoutNullStreams, task: GeminiTaskSession) {
  const { memory, signal, cwd, prompt, confirm } = task;
  const send = (message: object) => {
    signal.throwIfAborted();
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  };
  let sessionId = "";
  let expected = 1;
  send({
    id: expected,
    method: "initialize",
    params: { protocolVersion: 1, clientCapabilities: {} },
  });
  for await (const message of readMessages(child)) {
    signal.throwIfAborted();
    const { id, method, params, result } = message;
    if (method) {
      if (id !== undefined) {
        if (method !== "session/request_permission")
          send({ id, error: { code: -32601, message: "Unsupported request" } });
        else send({ id, result: { outcome: await permissionOutcome(params, sessionId, confirm) } });
      } else if (method === "session/update") {
        // Never stream raw ACP frames, tool arguments or memory results to the shared transcript.
        const update = updateSchema.safeParse(params);
        if (update.success && sessionId && sessionId === update.data.sessionId)
          process.stdout.write(stripVTControlCharacters(update.data.update.content.text));
      }
      continue;
    }
    if (id !== expected || message.error !== undefined) return false;
    if (expected === 1) {
      z.object({ protocolVersion: z.literal(1) }).parse(result);
      send({
        id: ++expected,
        method: "session/new",
        params: {
          cwd,
          mcpServers: [
            { name: "agentdesk_memory", command: memory.command, args: memory.args, env: [] },
          ],
        },
      });
    } else if (expected === 2) {
      sessionId = z.object({ sessionId: z.string().min(1) }).parse(result).sessionId;
      if (!memory.connected()) return false;
      send({
        id: ++expected,
        method: "session/prompt",
        params: { sessionId, prompt: [{ type: "text", text: prompt }] },
      });
    } else return z.object({ stopReason: z.literal("end_turn") }).safeParse(result).success;
  }
  return false;
}

// ACP binds the server to this task only. It does not require a workspace settings file,
// an override of managed settings, or modifying the developer's trusted folders.
export async function runGeminiTaskSession(task: GeminiTaskSession) {
  const { catalog } = cliTranslation("team-command");
  task.signal.throwIfAborted();
  const child = spawn(task.command, [...task.args, "--acp"], {
    cwd: task.cwd,
    stdio: "pipe",
    detached: true,
  });
  child.stderr.resume();
  const exited = once(child, "close").catch(() => undefined);
  const terminate = (signal: NodeJS.Signals) => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    try {
      process.kill(-child.pid, signal);
    } catch {
      child.kill(signal);
    }
  };
  const stop = () => {
    // Break a pending stdout read even if the CLI ignores the termination request.
    child.stdout.destroy();
    terminate("SIGTERM");
  };
  child.stdin.on("error", stop);
  task.signal.addEventListener("abort", stop, { once: true });
  try {
    const completed = await runPrompt(child, task).catch(() => false);
    task.signal.throwIfAborted();
    if (!completed) throw new Error(catalog.geminiSessionFailed);
    return 0;
  } finally {
    task.signal.removeEventListener("abort", stop);
    child.stdin.end();
    stop();
    const timer = setTimeout(() => terminate("SIGKILL"), 2000);
    await exited;
    clearTimeout(timer);
  }
}
