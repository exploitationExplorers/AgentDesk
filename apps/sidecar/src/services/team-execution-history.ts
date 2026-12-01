import {
  AppError,
  ErrorCode,
  teamExecutionText,
  type TeamExecutionEntry,
  type TeamExecutionInput,
  type TeamExecutionPage,
} from "@agentdesk/shared";
import { nowIso } from "../util";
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
  constructor(private readonly records: AsyncDocumentRepository<TeamExecutionRecord>) {}

  async page(roomId: string, taskId: string, after: number): Promise<TeamExecutionPage> {
    const history = await this.load(roomId, taskId);
    const first = history?.entries[0];
    const entries = (history?.entries ?? [])
      .filter((entry) => entry.seq > after)
      .slice(0, PAGE_SIZE);
    return {
      entries,
      cursor: entries.at(-1)?.seq ?? Math.min(after, history?.sequence ?? 0),
      truncated: first !== undefined && first.seq > after + 1,
    };
  }

  /** The caller holds the room transaction and has validated the active worker lease. */
  async append(
    roomId: string,
    task: { id: string; attempt: number },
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
