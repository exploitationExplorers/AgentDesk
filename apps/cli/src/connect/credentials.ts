import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { z } from "zod";
import { DeviceIdentity, RemoteId } from "@agentdesk/shared";
import { cliTranslation } from "../i18n/i18n.js";

const Credentials = z.strictObject({
  schemaVersion: z.literal(1),
  server: z.string().url(),
  hostId: RemoteId,
  userId: RemoteId,
  identity: DeviceIdentity,
  projects: z.array(RemoteId).min(1).max(32),
  privateKey: z.string().min(32).max(256),
  enabled: z.boolean(),
});
export type ConnectorCredentials = z.infer<typeof Credentials>;
export function connectorPath(home: string) {
  return join(home, "connect", "device.json");
}
export function serverOrigin(input: string) {
  const url = new URL(input);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw new Error(cliTranslation("device-connector").catalog.invalidServer);
  return url.origin;
}
export function readConnector(home: string): ConnectorCredentials | undefined {
  const file = connectorPath(home);
  if (!existsSync(file)) return;
  if (lstatSync(file).isSymbolicLink() || lstatSync(join(home, "connect")).isSymbolicLink())
    throw new Error(cliTranslation("device-connector").catalog.symlinkCredentials);
  const value = Credentials.parse(JSON.parse(readFileSync(file, "utf8")));
  serverOrigin(value.server);
  return value;
}
export function writeConnector(home: string, input: ConnectorCredentials) {
  const value = Credentials.parse(input);
  serverOrigin(value.server);
  const directory = join(home, "connect");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (lstatSync(directory).isSymbolicLink())
    throw new Error(cliTranslation("device-connector").catalog.symlinkCredentialDirectory);
  // Set the directory ACL before writing the private key because Windows ignores file modes.
  if (process.platform === "win32") {
    const sid = execFileSync("whoami.exe", ["/user", "/fo", "csv", "/nh"], {
      encoding: "utf8",
      windowsHide: true,
    }).match(/S-1-5-[0-9-]+/)?.[0];
    if (!sid) throw new Error(cliTranslation("device-connector").catalog.windowsIdentityRequired);
    execFileSync("icacls.exe", [directory, "/inheritance:r", "/grant:r", `*${sid}:(OI)(CI)F`], {
      stdio: "pipe",
      windowsHide: true,
    });
  } else chmodSync(directory, 0o700);
  const temporary = join(directory, `device-${crypto.randomUUID()}.tmp`);
  writeFileSync(temporary, JSON.stringify(value), { encoding: "utf8", mode: 0o600, flag: "wx" });
  renameSync(temporary, connectorPath(home));
}
