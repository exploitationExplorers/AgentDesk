import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "../../src/db/client";
import { TeamService } from "../../src/services/team";
import { createImageOperationsFixture } from "./image-operations-connector";

const sidecarDir = fileURLToPath(new URL("../../", import.meta.url));
const desktopDir = fileURLToPath(new URL("../../../desktop/", import.meta.url));
const fixtureDir = process.env.E2E_IMAGE_OPERATIONS_DIR;
const teamPort = process.env.TEAM_PORT;
if (!fixtureDir || !teamPort)
  throw new Error("Image operations Playwright configuration is required");
mkdirSync(fixtureDir, { mode: 0o700 });

const cert = join(fixtureDir, "connector.pem");
const key = join(fixtureDir, "connector-key.pem");
const dataDir = join(fixtureDir, "data");
const webRoot = join(fixtureDir, "web");
const adminKeyFile = join(fixtureDir, "admin-key");
const connectorFile = join(fixtureDir, "connector.json");

try {
  const certificateConfig = join(fixtureDir, "certificate.cnf");
  writeFileSync(
    certificateConfig,
    `[req]\nprompt=no\ndistinguished_name=local\nx509_extensions=extensions\n[local]\nCN=127.0.0.1\n[extensions]\nsubjectAltName=IP:127.0.0.1\n`,
    { mode: 0o600 },
  );
  execFileSync("openssl", [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "1",
    "-config",
    certificateConfig,
    "-keyout",
    key,
    "-out",
    cert,
  ]);
  execFileSync("pnpm", ["exec", "vite", "build", "--mode", "team", "--outDir", webRoot], {
    cwd: desktopDir,
    stdio: "inherit",
    timeout: 120_000,
  });

  mkdirSync(dataDir, { mode: 0o700 });
  const database = openDatabase(dataDir);
  let roomId: string;
  try {
    const teams = new TeamService(database.db);
    const owner = await teams.create({
      name: "目录运营演练",
      ownerName: "项目负责人",
      goal: "核对测试目录的图片更新与恢复",
      repository: "https://example.com/fixtures/catalog.git",
      baseRevision: "a".repeat(40),
    });
    roomId = owner.room.id;
    const invitation = await teams.invite(await teams.authenticate(owner.token));
    const operator = await teams.join({ code: invitation.code, name: "运营成员" });
    writeFileSync(join(fixtureDir, "sessions.json"), JSON.stringify({ owner, operator }), {
      mode: 0o600,
    });
  } finally {
    database.close();
  }
  const token = randomBytes(32).toString("hex");
  const connector = createImageOperationsFixture(
    { cert: readFileSync(cert), key: readFileSync(key) },
    token,
    join(fixtureDir, "ledger.json"),
  );
  connector.listen(0, "127.0.0.1");
  await once(connector, "listening");
  try {
    const address = connector.address();
    if (!address || typeof address === "string") throw new Error("Missing loopback HTTPS address");
    writeFileSync(adminKeyFile, randomBytes(32).toString("hex"), { mode: 0o600 });
    writeFileSync(
      connectorFile,
      JSON.stringify({
        name: "本机测试目录",
        environment: "test",
        roomId,
        datasetId: randomUUID(),
        endpoint: `https://127.0.0.1:${address.port}/`,
        token,
        recordIds: ["product-a", "product-b"],
        searchByName: true,
        restoreImages: true,
      }),
      { mode: 0o600 },
    );
    const teamServer = spawn(process.execPath, ["--import", "tsx", "src/team.ts"], {
      cwd: sidecarDir,
      env: {
        ...process.env,
        TEAM_ADMIN_KEY_FILE: adminKeyFile,
        TEAM_DATA_DIR: dataDir,
        TEAM_IMAGE_CONNECTOR_FILE: connectorFile,
        TEAM_PUBLIC_ORIGIN: "",
        TEAM_WEB_ROOT: webRoot,
        NODE_EXTRA_CA_CERTS: cert,
      },
      stdio: "inherit",
    });
    const stop = () => teamServer.kill("SIGTERM");
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    try {
      const [code] = await once(teamServer, "exit");
      process.exitCode = code ?? 1;
    } finally {
      process.off("SIGTERM", stop);
      process.off("SIGINT", stop);
    }
  } finally {
    connector.close();
    connector.closeAllConnections();
  }
} finally {
  rmSync(fixtureDir, { recursive: true, force: true });
}
