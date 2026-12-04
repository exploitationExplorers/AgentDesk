import { apiRequest } from "../client.js";
import { cliTranslation } from "../i18n/i18n.js";
import { serviceStatus, startService, stopService } from "../lifecycle.js";

export async function restartConnector(home: string, workerPath: string) {
  const { catalog } = cliTranslation("device-connector");
  const current = await serviceStatus(home);
  if (current.status === "running") {
    const tasks = await (
      await apiRequest<Array<{ status: string }>>(current.state, "/tasks")
    ).json();
    if (
      tasks.some(
        (task) =>
          !["succeeded", "failed", "cancelled", "completed", "closed"].includes(task.status),
      )
    )
      throw new Error(catalog.restartPendingTasks);
    await stopService(home);
  }
  return startService(home, { workerPath, port: current.state?.port });
}
