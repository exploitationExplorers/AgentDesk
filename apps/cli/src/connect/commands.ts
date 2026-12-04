import type { CliValues } from "../args.js";
import { apiRequest } from "../client.js";
import { cliTranslation } from "../i18n/i18n.js";
import { serviceStatus } from "../lifecycle.js";
import {
  installConnectorAutostart,
  monitorConnector,
  uninstallConnectorAutostart,
} from "./autostart.js";
import { restartConnector } from "./connector-service.js";
import { readConnector, writeConnector, type ConnectorCredentials } from "./credentials.js";
import { pairConnector } from "./pairing.js";
import { proveDevice } from "./protocol.js";

export async function connectCommand(
  home: string,
  workerPath: string,
  action: string,
  values: CliValues,
) {
  const { catalog } = cliTranslation("device-connector");
  const saved = readConnector(home);
  if (action === "install") {
    installConnectorAutostart(home, workerPath);
    console.info(catalog.autostartInstalled);
    return;
  }
  if (action === "uninstall") {
    uninstallConnectorAutostart(home);
    console.info(catalog.autostartRemoved);
    return;
  }
  if (action === "monitor") {
    await monitorConnector(home, workerPath);
    return;
  }
  if (action === "status") {
    const state = await serviceStatus(home);
    const status =
      state.status === "running"
        ? await (
            await apiRequest<Record<string, unknown>>(state.state, "/cli/connect/status")
          ).json()
        : { state: "stopped" };
    console.info(
      JSON.stringify(
        {
          server: saved?.server,
          hostId: saved?.hostId,
          projects: saved?.projects,
          ...status,
        },
        null,
        2,
      ),
    );
    return;
  }
  if (action === "revoke") return revokeConnector(home, saved);
  if (action === "start") return startPairedConnector(home, workerPath, saved);
  if (action !== "pair") throw new Error(cliTranslation("command-line").catalog.connectActions);
  await pairConnector(home, workerPath, values, saved);
}

async function revokeConnector(home: string, saved: ConnectorCredentials | undefined) {
  const { catalog } = cliTranslation("device-connector");
  if (!saved) throw new Error(catalog.unpaired);
  writeConnector(home, { ...saved, enabled: false });
  const current = await serviceStatus(home);
  if (current.status === "running")
    await apiRequest(current.state, "/cli/connect/stop", { method: "POST", body: "{}" });
  try {
    await proveDevice(saved, "revoke");
    console.info(catalog.revoked);
  } catch {
    console.info(catalog.revocationOffline);
  }
}

async function startPairedConnector(
  home: string,
  workerPath: string,
  saved: ConnectorCredentials | undefined,
) {
  const { catalog } = cliTranslation("device-connector");
  if (!saved) throw new Error(catalog.pairFirst);
  // Check the server before enabling a device that may have been revoked.
  const { device } = await proveDevice<{ device: { state: string } }>(saved, "status");
  if (device.state !== "active") throw new Error(catalog.inactiveDevice);
  writeConnector(home, { ...saved, enabled: true });
  await restartConnector(home, workerPath);
  console.info(catalog.connectorStarted);
}
