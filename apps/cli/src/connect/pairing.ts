import { generateKeyPairSync, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { hostname } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { DeviceIdentity, devicePairProof } from "@agentdesk/shared";
import type { CliValues } from "../args.js";
import { apiRequest } from "../client.js";
import { cliTranslation } from "../i18n/i18n.js";
import { runningState } from "../lifecycle.js";
import { question } from "../terminal.js";
import { restartConnector } from "./connector-service.js";
import { serverOrigin, writeConnector, type ConnectorCredentials } from "./credentials.js";
import { devicePost, proveDevice, signDevice } from "./protocol.js";

interface PairingProject {
  id: string;
  name: string;
  path: string;
}

async function selectPairingProjects(
  projects: PairingProject[],
  values: CliValues,
  automated: boolean,
): Promise<PairingProject[]> {
  const { catalog, translate } = cliTranslation("device-connector");
  if (automated) {
    const wanted = new Set(
      (values.project ?? [])
        .flatMap((value) => value.split(","))
        .map((selector) => selector.trim())
        .filter(Boolean),
    );
    const selected = projects.filter(
      (project) => wanted.has(project.id) || wanted.has(project.name),
    );
    if (selected.length !== wanted.size)
      throw new Error(
        translate("projectsNotFound", {
          projects: projects.map((project) => `${project.id} (${project.name})`).join(", "),
        }),
      );
    return selected;
  }

  projects.forEach((project, index) =>
    console.info(`${index + 1}. ${project.name}  ${project.path}`),
  );
  const selection = await question(catalog.projectSelectionPrompt, {
    validate: (value) =>
      /^\d+(,\s*\d+)*$/.test(value) ? undefined : catalog.projectSelectionFormat,
  });
  const picked = [...new Set(selection.split(",").map((value) => Number(value.trim()) - 1))].map(
    (index) => projects[index],
  );
  if (picked.some((project) => !project)) throw new Error(catalog.projectNumberMissing);
  return picked.filter((project): project is PairingProject => project !== undefined);
}

async function readPairingCode(values: CliValues, automated: boolean): Promise<string> {
  const { catalog } = cliTranslation("device-connector");
  const provided = values.code?.trim() || process.env.AGENTDESK_PAIR_CODE?.trim();
  if (!provided && automated) throw new Error(catalog.automatedCodeRequired);
  const code = provided || (await question(catalog.codePrompt, { secret: true }));
  if (!/^[A-Za-z0-9_-]{24}$/.test(code)) throw new Error(catalog.invalidCode);
  return code;
}

async function readPairingOptions(values: CliValues, saved: ConnectorCredentials | undefined) {
  const { catalog } = cliTranslation("device-connector");
  const automated = Boolean(values.yes && values.server && values.project?.length);
  if (!automated && (!process.stdin.isTTY || !process.stderr.isTTY))
    throw new Error(catalog.pairNeedsTerminal);
  if (saved?.enabled) throw new Error(catalog.alreadyPaired);
  const server = serverOrigin(values.server ?? (await question(catalog.serverPrompt)));
  return { automated, server };
}

export async function pairConnector(
  home: string,
  workerPath: string,
  values: CliValues,
  saved: ConnectorCredentials | undefined,
) {
  const { catalog, translate } = cliTranslation("device-connector");
  const { automated, server } = await readPairingOptions(values, saved);
  const state = await runningState(home, workerPath);
  const projects = await (await apiRequest<PairingProject[]>(state, "/projects")).json();
  if (!projects.length) throw new Error(catalog.noProjects);
  const selectedProjects = await selectPairingProjects(projects, values, automated);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const secret = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
  const identity = DeviceIdentity.parse({
    name: hostname(),
    platform: process.platform,
    instanceId: saved?.identity.instanceId ?? randomUUID(),
    publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    projects: selectedProjects.map((project) => ({
      id: project.id,
      name: project.name,
      path: realpathSync(project.path),
    })),
  });
  console.info(translate("pairingSummary", { server, home, name: identity.name }));
  for (const project of identity.projects)
    console.info(translate("authorizedProject", { name: project.name, path: project.path }));
  if (!automated && (await question(catalog.confirmScopePrompt)) !== "yes")
    throw new Error(catalog.pairCancelled);
  const code = await readPairingCode(values, automated);
  const claim = await devicePost<{ hostId: string; fingerprint: string; expiresAt: string }>(
    server,
    "/pair",
    {
      code,
      identity,
      signature: signDevice(secret, devicePairProof(server, code, identity)),
    },
  );
  console.info(translate("fingerprintPrompt", { fingerprint: claim.fingerprint }));
  const credentials: ConnectorCredentials = {
    schemaVersion: 1,
    server,
    hostId: claim.hostId,
    userId: "pending",
    identity,
    projects: identity.projects.map((project) => project.id),
    privateKey: secret,
    enabled: true,
  };
  await confirmPairing(home, workerPath, credentials, claim.expiresAt, automated);
}

async function confirmPairing(
  home: string,
  workerPath: string,
  pendingCredentials: ConnectorCredentials,
  expiresAt: string,
  automated: boolean,
) {
  const { catalog, translate } = cliTranslation("device-connector");
  const deadline = Date.parse(expiresAt);
  while (Date.now() < deadline) {
    const { device } = await proveDevice<{
      device: { state: string; userId: string; projects: string[] };
    }>(pendingCredentials, "status");
    if (device.state === "confirmed") {
      const accepted = pendingCredentials.identity.projects.filter((project) =>
        device.projects.includes(project.id),
      );
      if (accepted.length !== device.projects.length || !accepted.length)
        throw new Error(catalog.unselectedProjects);
      console.info(
        translate("acceptedProjects", {
          projects: accepted.map((project) => project.name).join(catalog.projectSeparator),
        }),
      );
      if (!automated && (await question(catalog.confirmPairPrompt)) !== "yes")
        throw new Error(catalog.pairCancelled);
      await proveDevice(pendingCredentials, "confirm");
      writeConnector(home, {
        ...pendingCredentials,
        userId: device.userId,
        projects: device.projects,
      });
      await restartConnector(home, workerPath);
      console.info(catalog.pairComplete);
      return;
    }
    await delay(3000);
  }
  throw new Error(catalog.pairExpired);
}
