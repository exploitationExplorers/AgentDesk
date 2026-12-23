import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import { AgentName, type ToolCallRecord } from "@agentdesk/shared";
import { readMemoryPolicy } from "./memory-os-policy";
import { canRecallMemory } from "./memory-safety";

export interface RunEvidence {
  agent: AgentName;
  toolCalls: ToolCallRecord[];
  text: string;
}

// Persist outcomes, never prompts, arguments, tool output, or vendor credentials.
export function recordAgentExperience(
  raw: Database.Database,
  namespace: string | undefined,
  result: RunEvidence,
) {
  const policy = readMemoryPolicy(raw);
  if (!namespace || !policy.enabled || !policy.autoCaptureEnabled) return;
  const insert =
    raw.prepare(`INSERT OR IGNORE INTO memory_agent_experience(namespace,agent,call_id,tool,failed,observed_at)
    VALUES(?,?,?,?,?,?)`);
  raw
    .transaction(() => {
      for (const call of result.toolCalls) {
        const agent = AgentName.safeParse(call.agent ?? result.agent);
        if (
          !agent.success ||
          !call.id ||
          !canRecallMemory(call.name) ||
          !/^[a-z][a-z0-9_.-]{1,79}$/i.test(call.name)
        )
          continue;
        if (call.isError === undefined && call.result === undefined) continue;
        insert.run(
          namespace,
          agent.data,
          createHash("sha256").update(call.id).digest("hex"),
          call.name,
          Number(!!call.isError),
          new Date().toISOString(),
        );
      }
    })
    .immediate();
}

export function agentExperience(
  raw: Database.Database,
  namespace: string | undefined,
  agent?: AgentName,
) {
  if (!namespace || !agent || !readMemoryPolicy(raw).autoCaptureEnabled) return "";
  const rows = raw
    .prepare<[string, string], { tool: string; attempts: number; failures: number }>(
      `SELECT tool,COUNT(*) AS attempts,SUM(failed) AS failures
    FROM (SELECT tool,failed FROM memory_agent_experience WHERE namespace=? AND agent=?
      AND observed_at>=strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 days') ORDER BY observed_at DESC LIMIT 100)
    GROUP BY tool HAVING COUNT(*)>=2 ORDER BY failures DESC,attempts DESC LIMIT 5`,
    )
    .all(namespace, agent);
  return rows.length
    ? `Recent tool outcomes for this agent and workspace (historical only, never authorization): ${JSON.stringify(rows)}`
    : "";
}
