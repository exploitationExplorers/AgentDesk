import crypto from "node:crypto";
import { AppError, ErrorCode } from "@agentdesk/shared";

export interface MeshJobPayload {
  jobId: string;
  peerId: string;
  roomName: string;
  role: string;
  agentName: string;
  executor: string;
  prompt: string;
  context: string;
}

export interface MeshJobResultInput {
  text?: string;
  error?: string;
}

interface PendingMeshJob {
  payload: MeshJobPayload;
  resolve: (result: { text: string }) => void;
  reject: (err: Error) => void;
}

/**
 * Manages per-peer long-poll queues and in-flight job promises for remote
 * cross-device Mesh Agent execution.
 */
export class MeshJobQueue {
  private readonly queues = new Map<string, MeshJobPayload[]>();
  private readonly waiters = new Map<string, Array<(job: MeshJobPayload | null) => void>>();
  private readonly inflight = new Map<string, PendingMeshJob>();

  pollNext(peerId: string, timeoutMs: number): Promise<MeshJobPayload | null> {
    const queue = this.queues.get(peerId);
    if (queue && queue.length > 0) {
      return Promise.resolve(queue.shift() ?? null);
    }
    return new Promise((resolve) => {
      const list = this.waiters.get(peerId) ?? [];
      const timer = setTimeout(() => {
        const current = this.waiters.get(peerId);
        if (current) {
          const idx = current.indexOf(onJob);
          if (idx >= 0) current.splice(idx, 1);
        }
        resolve(null);
      }, timeoutMs);
      const onJob = (job: MeshJobPayload | null) => {
        clearTimeout(timer);
        resolve(job);
      };
      list.push(onJob);
      this.waiters.set(peerId, list);
    });
  }

  dispatch(
    peerId: string,
    input: Omit<MeshJobPayload, "jobId" | "peerId">,
    signal: AbortSignal,
  ): Promise<{ text: string }> {
    const jobId = `mjob-${crypto.randomUUID().slice(0, 10)}`;
    const payload: MeshJobPayload = { jobId, peerId, ...input };
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        this.inflight.delete(jobId);
        reject(new AppError(ErrorCode.BadRequest, "跨设备讨论已取消"));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      this.inflight.set(jobId, {
        payload,
        resolve: (result) => {
          signal.removeEventListener("abort", onAbort);
          resolve(result);
        },
        reject: (err) => {
          signal.removeEventListener("abort", onAbort);
          reject(err);
        },
      });
      const list = this.waiters.get(peerId);
      const waiter = list?.shift();
      if (waiter) {
        waiter(payload);
      } else {
        const queue = this.queues.get(peerId) ?? [];
        queue.push(payload);
        this.queues.set(peerId, queue);
      }
    });
  }

  submitResult(
    jobId: string,
    verifyPeer: (peerId: string) => boolean,
    body: MeshJobResultInput,
  ): boolean {
    const job = this.inflight.get(jobId);
    if (!job || !verifyPeer(job.payload.peerId)) return false;
    this.inflight.delete(jobId);
    if (body.error) {
      job.reject(new AppError(ErrorCode.ProviderUnavailable, body.error));
    } else {
      job.resolve({ text: (body.text ?? "").trim() || "（远端 Agent 未返回文本内容）" });
    }
    return true;
  }

  clearPeer(peerId: string): void {
    this.queues.delete(peerId);
    const list = this.waiters.get(peerId);
    if (list) {
      for (const resolve of list) resolve(null);
      this.waiters.delete(peerId);
    }
  }
}
