import { setTimeout as delay } from "node:timers/promises";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { TeamCheckAssignment, TeamCheckSurface, TeamCheckResult } from "@agentdesk/shared";
import { cliTranslation } from "../i18n/i18n.js";
import { teamRequest, type TeamConnection } from "./client.js";

// The project cannot choose an endpoint or command on the runner machine.
const Observer = z.strictObject({
  roomId: z.uuid(),
  surface: TeamCheckSurface,
  port: z.number().int().min(1024).max(65535),
  skill: TeamCheckAssignment.shape.skill,
});
export async function checkNextSurface(
  connection: TeamConnection,
  config: unknown,
  signal: AbortSignal,
) {
  const { catalog } = cliTranslation("team-command");
  const observer = Observer.parse(config);
  if (observer.roomId !== connection.roomId) throw new Error(catalog.runnerProjectMismatch);
  const next = TeamCheckAssignment.nullable().parse(
    await teamRequest<unknown>(
      connection.server,
      connection.token,
      "/operations/checks/next",
      undefined,
      signal,
    ),
  );
  if (!next) return;
  if (
    next.roomId !== observer.roomId ||
    next.surface !== observer.surface ||
    next.skill.entryId !== observer.skill.entryId ||
    next.skill.version !== observer.skill.version
  )
    throw new Error(catalog.observerMismatch);
  const response = await fetch(`http://127.0.0.1:${observer.port}/observe`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(next),
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
  });
  if (!response.ok) throw new Error(catalog.observerFailed);
  const observation = TeamCheckResult.parse(await response.json());
  await teamRequest(
    connection.server,
    connection.token,
    "/operations/checks/result",
    { ...observation, id: next.id, surface: next.surface, operationId: next.operationId },
    signal,
  );
  console.info(catalog.observerSent);
}
export async function observeTeamOrders(
  connection: TeamConnection,
  path: string | undefined,
  once: boolean,
) {
  const { catalog } = cliTranslation("team-command");
  if (!path) throw new Error(catalog.observerArguments);
  const config = Observer.parse(JSON.parse(readFileSync(path, "utf8")));
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    do {
      await checkNextSurface(connection, config, controller.signal);
      if (once) return;
      await delay(5000, undefined, { signal: controller.signal });
    } while (!controller.signal.aborted);
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
