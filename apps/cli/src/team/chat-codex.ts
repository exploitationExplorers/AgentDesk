import { z } from "zod";
import { ChatProbeError } from "./chat-diagnostics.js";
import { runProcess } from "./chat-process.js";

// Keep the user's provider inside Codex. AgentDesk never parses or copies its credentials.
const restrictions = [
  ...[
    "plugins",
    "apps",
    "hooks",
    "shell_tool",
    "shell_snapshot",
    "unified_exec",
    "multi_agent_v2",
    "multi_agent",
    "image_generation",
    "memories",
  ].flatMap((feature) => ["--disable", feature]),
  "--enable",
  "skip_host_skill_discovery",
  ...[
    "notify=[]",
    "mcp_servers={}",
    "project_doc_max_bytes=0",
    'developer_instructions=""',
    'user_instructions=""',
    'web_search="disabled"',
  ].flatMap((setting) => ["-c", setting]),
];

const serverList = z.array(z.object({ name: z.string(), enabled: z.boolean() }));
async function enabledServers(command: string, args: string[], cwd: string, signal: AbortSignal) {
  const result = await runProcess(
    command,
    [...args, "mcp", "list", "--json"],
    "",
    signal,
    131072,
    cwd,
  );
  if (result.code !== 0) throw new ChatProbeError("isolation_failed", "CHAT_CONFIG_CHECK");
  return serverList.parse(JSON.parse(result.output)).filter((server) => server.enabled);
}

export async function localCodexOptions(command: string, cwd: string, signal: AbortSignal) {
  const args = [...restrictions];
  const active = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
  // Some builds inject node_repl even when the configured MCP table is empty.
  const servers = await enabledServers(command, args, cwd, active);
  if (servers.length === 1 && servers[0]?.name === "node_repl") {
    args.push("-c", "mcp_servers.node_repl.enabled=false");
    if (!(await enabledServers(command, args, cwd, active)).length) return args;
  }
  if (servers.length) throw new ChatProbeError("isolation_failed", "CHAT_ACTIVE_TOOLS");
  return args;
}

const protocolEvent = z.object({ type: z.string(), item: z.unknown().optional() });
const startupNotice = z.object({
  type: z.literal("item.completed"),
  item: z.object({ type: z.literal("error") }),
});
const answer = z.object({ type: z.literal("agent_message"), text: z.string().min(1) });

export function finalCodexReply(output: string) {
  const events = output
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => protocolEvent.parse(JSON.parse(line)));
  if (events.shift()?.type !== "thread.started") throw new Error("CHAT_UNEXPECTED_EVENTS");
  // Codex can report startup diagnostics before the turn. Never relay those to the room.
  const turnIndex = events.findIndex((event) => event.type === "turn.started");
  if (
    turnIndex < 0 ||
    !events.slice(0, turnIndex).every((event) => startupNotice.safeParse(event).success)
  )
    throw new Error("CHAT_UNEXPECTED_EVENTS");
  const [, reply, completed] = events.slice(turnIndex);
  if (
    events.length !== turnIndex + 3 ||
    reply?.type !== "item.completed" ||
    completed?.type !== "turn.completed"
  )
    throw new Error("CHAT_UNEXPECTED_EVENTS");
  return answer.parse(reply.item).text;
}
