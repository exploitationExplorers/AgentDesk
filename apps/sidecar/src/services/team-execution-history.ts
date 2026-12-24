import { randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  teamExecutionText,
  type TeamDelivery,
  type TeamExecutionEntry,
  type TeamExecutionInput,
  type TeamExecutionPage,
} from "@agentdesk/shared";
import { nowIso } from "../util";
import { EventHub } from "../events";
import type { AsyncDocumentRepository } from "./storage/async-ports";

export interface TeamExecutionRecord {
  id: string;
  roomId: string;
  sequence: number;
  entries: TeamExecutionEntry[];
}

const PAGE_SIZE = 100;
const RETAINED_ENTRIES = 240;

export class TeamExecutionHistory {
  private readonly updates = new EventHub();

  constructor(private readonly records: AsyncDocumentRepository<TeamExecutionRecord>) {}

  subscribe(
    actor: { roomId: string; memberId: string; kind: "human" | "agent"; credentialId?: string },
    taskId: string,
    wake: () => void,
    revoke: () => void,
  ): () => void {
    const { roomId, memberId, kind, credentialId } = actor;
    const stopTask = this.updates.subscribe(`${roomId}:task:${taskId}`, wake);
    const stopAccess = this.updates.subscribe(`${roomId}:${kind}:${memberId}`, revoke);
    const stopCredential = credentialId
      ? this.updates.subscribe(`${roomId}:credential:${credentialId}`, revoke)
      : undefined;
    return () => {
      stopTask();
      stopAccess();
      stopCredential?.();
    };
  }

  notifyCredentialRevoked(roomId: string, credentialId: string): void {
    this.updates.publish(`${roomId}:credential:${credentialId}`, undefined);
  }

  notifyAppend(roomId: string, taskId: string): void {
    this.updates.publish(`${roomId}:task:${taskId}`, undefined);
  }

  notifyRevoked(roomId: string, memberId: string, connectionOnly: boolean): void {
    this.updates.publish(`${roomId}:agent:${memberId}`, undefined);
    if (!connectionOnly) this.updates.publish(`${roomId}:human:${memberId}`, undefined);
  }

  async page(roomId: string, taskId: string, after: number): Promise<TeamExecutionPage> {
    const history = await this.load(roomId, taskId);
    const sequence = history?.sequence ?? 0;
    // A restored database may predate the client's cursor; replay the retained history.
    const start = after > sequence ? 0 : after;
    const first = history?.entries[0];
    const entries = (history?.entries ?? [])
      .filter((entry) => entry.seq > start)
      .slice(0, PAGE_SIZE);
    return {
      entries,
      cursor: entries.at(-1)?.seq ?? start,
      truncated: first !== undefined && first.seq > start + 1,
    };
  }

  recordDelivery(
    roomId: string,
    task: { id: string; attempt: number; branch: string },
    delivery: TeamDelivery,
  ): Promise<number> {
    const checkEntries = delivery.checks.map<TeamExecutionInput>(({ name, exitCode }) => ({
      id: randomUUID(),
      kind: "check",
      text: `执行器上报检查：${name}（退出码 ${exitCode}）`,
    }));
    return this.append(roomId, task, [
      {
        id: randomUUID(),
        kind: "stage",
        text: `执行器交付：${task.branch} @ ${delivery.revision}`,
      },
      ...checkEntries,
    ]);
  }

  /** The caller holds the room transaction and has validated the active worker lease. */
  async append(
    roomId: string,
    task: { id: string; attempt: number; runnerConnectionId?: string },
    entries: readonly TeamExecutionInput[],
  ): Promise<number> {
    const history: TeamExecutionRecord = (await this.load(roomId, task.id)) ?? {
      id: task.id,
      roomId,
      sequence: 0,
      entries: [],
    };
    const recordedIds = new Set(history.entries.map((entry) => entry.id));
    for (const entry of entries) {
      if (recordedIds.has(entry.id)) continue;
      const text = teamExecutionText(entry.text);
      if (!text) continue;
      recordedIds.add(entry.id);
      history.entries.push({
        ...entry,
        ...(task.runnerConnectionId && { connectionId: task.runnerConnectionId }),
        text,
        seq: ++history.sequence,
        attempt: task.attempt,
        createdAt: nowIso(),
      });
    }
    history.entries = history.entries.slice(-RETAINED_ENTRIES);
    await this.records.put(history);
    return history.sequence;
  }

  private async load(roomId: string, taskId: string): Promise<TeamExecutionRecord | undefined> {
    const history = await this.records.get(taskId);
    if (history && history.roomId !== roomId) throw new AppError(ErrorCode.NotFound, "任务不存在");
    return history;
  }
}
