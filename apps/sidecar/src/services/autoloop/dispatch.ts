import type { AutoloopClient, HubJob } from "@agentdesk/integrations";
import type { SecretStore } from "../../secrets";
import { newId } from "../../util";
import type { TaskService } from "../tasks";
import type { AutoloopOutbox } from "./outbox";
import { admitRun } from "./run-admission";
import type { AutoloopRunAttempts } from "./run-attempt";
import type { AutoloopStops } from "./stops";
import { stableId, type AutoloopStore, type RunLink } from "./store";

interface DispatchWork {
  link: RunLink;
  job: HubJob;
}

export class AutoloopDispatch {
  private polling?: Promise<void>;
  private active?: {
    link: RunLink;
    controller: AbortController;
    promise: Promise<void>;
  };

  constructor(
    private readonly deps: {
      store: AutoloopStore;
      tasks: TaskService;
      secrets: SecretStore;
      attempts: AutoloopRunAttempts;
      outbox: AutoloopOutbox;
      stops: AutoloopStops;
      signal: AbortSignal;
      onFailure: () => void;
    },
  ) {}

  tick(client: AutoloopClient): Promise<void> {
    if (this.deps.signal.aborted) return Promise.resolve();
    return (this.polling ??= this.poll(client)
      .catch(this.deps.onFailure)
      .finally(() => {
        this.polling = undefined;
      }));
  }

  abortExecution(taskId: string): Promise<void> | undefined {
    const active = this.active;
    if (active?.link.taskId !== taskId) return undefined;
    active.controller.abort();
    return active.promise;
  }

  async drain(): Promise<void> {
    this.active?.controller.abort();
    await this.polling;
    await this.active?.promise;
  }

  private async poll(client: AutoloopClient): Promise<void> {
    const { store, tasks, outbox, stops, signal, onFailure } = this.deps;
    store.assertEpoch();
    await stops.recover(onFailure);
    if (signal.aborted) return;
    await outbox.flush();
    if (signal.aborted) return;
    const active = this.active;
    if (active) {
      const id = active.link.remoteRunId;
      const heartbeat = await client.work("heartbeat", 0, [id], signal);
      if (heartbeat.cancel.includes(id)) active.controller.abort();
      return;
    }
    let release = tasks.reserveExternalSlot();
    if (!release) {
      await client.work("capacity", 0, [], signal);
      return;
    }
    try {
      const link = store.links
        .list()
        .find(
          (item) =>
            (item.state === "prepared" || item.state === "running") &&
            !store.outbox.get(stableId("result", item.id)),
        );
      const work = link ? await this.recover(link) : await this.claim(client);
      if (!work || signal.aborted) return;
      this.launch(work, release);
      release = undefined;
    } finally {
      release?.();
    }
  }

  private async recover(link: RunLink): Promise<DispatchWork | undefined> {
    const token = this.deps.secrets.get(`autoloop:run:${link.id}`);
    if (token) return { link, job: { ...link.job, token } };
    await this.deps.attempts.attention(link);
    return undefined;
  }

  private async claim(client: AutoloopClient): Promise<DispatchWork | undefined> {
    const { store, tasks, secrets, signal } = this.deps;
    const { claims } = store;
    const { claim } = await tasks.transaction(async () => {
      store.assertEpoch();
      return claims.get("pending") ?? claims.put({ id: "pending", claim: newId() });
    });
    const { job } = await client.work(claim, 1, [], signal);
    signal.throwIfAborted();
    if (job) {
      // Commit the credential separately so the secret cache never observes a rolled-back write.
      await tasks.business.exclusive(async () => {
        signal.throwIfAborted();
        store.assertEpoch();
        secrets.set(`autoloop:run:${stableId("local", job.run, job.attempt)}`, job.token);
      });
    }
    return await tasks.transaction(async () => {
      signal.throwIfAborted();
      store.assertEpoch();
      const work = job ? { link: await admitRun(store, tasks, job, claim), job } : undefined;
      claims.delete("pending");
      return work;
    });
  }

  private launch({ link, job }: DispatchWork, release: () => void): void {
    const { attempts, signal, onFailure } = this.deps;
    const controller = new AbortController();
    const promise = attempts
      .execute(link, job, controller.signal, signal)
      .catch(onFailure)
      .finally(() => {
        this.active = undefined;
        release();
      });
    this.active = { link, controller, promise };
  }
}
