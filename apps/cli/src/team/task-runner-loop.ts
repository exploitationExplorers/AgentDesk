import { setTimeout as delay } from "node:timers/promises";
import {
  TeamClaim,
  TeamTaskKnowledge,
  type TeamDelivery,
  type TeamDetail,
} from "@agentdesk/shared";
import type { CliValues } from "../args.js";
import { cliTranslation } from "../i18n/i18n.js";
import { question } from "../terminal.js";
import { teamRequest, type TeamConnection } from "./client.js";
import { registerTeamDelivery } from "./delivery.js";
import { taskMemoryReader } from "./task-memory.js";
import { executionReporter } from "./execution.js";
import { executeTeamTask, localTeamConfig, type LocalTeamRunner } from "./runner.js";
import { gitCommand, readTeamCheckout } from "./checkout.js";

export async function workOnTeamTasks(connection: TeamConnection, values: CliValues) {
  const { catalog, translate } = cliTranslation("team-command");
  if (!values.repo || !values["runner-config"]) throw new Error(catalog.runnerArguments);
  const config = localTeamConfig(values["runner-config"]);
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const checkout = await readTeamCheckout(values.repo, gitCommand, shutdown.signal);
    console.info(translate("runnerOnline", { repository: checkout.origin }));
    while (!shutdown.signal.aborted) {
      const raw = await teamRequest<unknown>(connection.server, connection.token, "/claim", {
        repository: checkout.origin,
        capabilities: {
          runnerVersion: "0.1.4",
          protocolVersion: 1,
          executorKind: config.executor,
          tools: config.checks.map((check) => check.name).slice(0, 20),
          shareExecution: config.shareExecution,
        },
      });
      const claim = raw === null ? null : TeamClaim.parse(raw);
      if (!claim) {
        if (values.once) return;
        await delay(3000, undefined, { signal: shutdown.signal });
        continue;
      }
      if (claim.room.id !== connection.roomId || claim.task.roomId !== connection.roomId) {
        throw new Error(catalog.runnerProjectMismatch);
      }
      await runTeamClaim(connection, claim, checkout.repo, config, shutdown.signal);
      if (values.once || shutdown.signal.aborted) return;
    }
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}

async function runTeamClaim(
  connection: TeamConnection,
  claim: TeamClaim,
  repo: string,
  config: LocalTeamRunner,
  shutdownSignal: AbortSignal,
) {
  const { catalog, translate } = cliTranslation("team-command");
  const request = <T>(path: string, data?: unknown) =>
    teamRequest<T>(connection.server, connection.token, path, data);
  const controller = new AbortController();
  const signal = AbortSignal.any([
    shutdownSignal,
    controller.signal,
    AbortSignal.timeout(3600_000),
  ]);
  let progress = catalog.waitingForApproval;
  let heartbeatInFlight = false;
  const heartbeat = async () => {
    if (heartbeatInFlight || signal.aborted) return;
    heartbeatInFlight = true;
    try {
      await request(`/tasks/${claim.task.id}/progress`, { lease: claim.lease, progress });
    } catch {
      controller.abort();
    } finally {
      heartbeatInFlight = false;
    }
  };
  const timer = setInterval(() => void heartbeat(), 10_000);
  const secrets = [
    connection.token,
    claim.lease,
    ...Object.entries(process.env)
      .filter(([key]) => /key|token|password|secret/i.test(key))
      .map(([, value]) => value ?? ""),
  ];
  const reporter = executionReporter(
    (entries) =>
      request(`/tasks/${claim.task.id}/events`, {
        lease: claim.lease,
        entries,
      }),
    secrets,
  );
  reporter.emit({ kind: "stage", text: catalog.claimReceived });
  reporter.emit({
    kind: "notice",
    text: config.shareExecution
      ? catalog.executionSharingEnabled
      : catalog.executionSharingDisabled,
  });
  let delivery: TeamDelivery | undefined;
  try {
    const context = await request<TeamDetail>("/room");
    const readMemory = claim.taskMemory ? taskMemoryReader(connection, claim) : undefined;
    delivery = await executeTeamTask({
      claim,
      repo,
      config,
      signal,
      renewLease: async (stage) => {
        await teamRequest<unknown>(
          connection.server,
          connection.token,
          `/tasks/${claim.task.id}/progress`,
          { lease: claim.lease, progress: stage },
          signal,
        );
      },
      readMemory: readMemory
        ? async (requestSignal) => {
            const snapshot = await readMemory(requestSignal);
            if (config.shareExecution)
              reporter.emit({
                kind: "notice",
                text: translate("memoryRead", {
                  sources: snapshot.knowledge?.references.length ?? 0,
                  handoffs: snapshot.handoffs.length,
                }),
              });
            return snapshot;
          }
        : undefined,
      readKnowledge: claim.taskKnowledge
        ? async () => {
            const response = await teamRequest<unknown>(
              connection.server,
              connection.token,
              `/tasks/${claim.task.id}/knowledge`,
              { lease: claim.lease },
              signal,
            );
            const knowledge = TeamTaskKnowledge.nullable().parse(response);
            if (
              knowledge?.references.some((reference) => reference.projectId !== connection.roomId)
            ) {
              throw new Error(catalog.runnerProjectMismatch);
            }
            return knowledge;
          }
        : undefined,
      discussion: context.messages
        .filter((message) => !message.taskId || message.taskId === claim.task.id)
        .slice(-30)
        .map((message) => ({
          author:
            context.members.find((member) => member.id === message.authorId)?.name ??
            catalog.discussionFallback,
          kind: message.authorKind,
          content: message.content.slice(0, 2000),
        })),
      confirm: async (message) =>
        (await question(translate("confirmPrompt", { message }), { signal })) === "yes",
      summarize: () => question(catalog.summaryPrompt, { signal }),
      progress: (value) => {
        progress = value;
        reporter.emit({ kind: "stage", text: value });
        console.info(value);
        void heartbeat();
      },
      execution: config.shareExecution ? reporter.emit : undefined,
    });
    reporter.emit({ kind: "stage", text: catalog.executionComplete });
  } catch (error) {
    clearInterval(timer);
    console.error(error instanceof Error ? error.message : catalog.executionIncomplete);
    console.error(catalog.deliveryIncomplete);
    reporter.emit({ kind: "notice", text: catalog.executionIncompleteNotice });
    await reporter.close();
    await request(`/tasks/${claim.task.id}/block`, {
      lease: claim.lease,
      progress: catalog.blockProgress,
    }).catch(() => undefined);
  } finally {
    clearInterval(timer);
    await reporter.close();
  }
  if (delivery) {
    // Once Git has accepted the push, a missing team receipt is a separate outcome.
    await registerTeamDelivery(connection, claim, delivery, shutdownSignal);
    console.info(catalog.deliveryRegistered);
  }
}
