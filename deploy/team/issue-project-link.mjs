import { readFile } from "node:fs/promises";

const [publicOrigin, adminKeyFile, port = "17895", scope] = process.argv.slice(2);

async function issue() {
  const url = new URL(publicOrigin ?? "");
  if (
    url.protocol !== "https:" ||
    url.origin !== publicOrigin ||
    !adminKeyFile ||
    !/^\d{1,5}$/.test(port) ||
    Number(port) < 1 ||
    Number(port) > 65_535 ||
    (scope !== undefined && scope !== "--configure-planner")
  ) {
    throw new Error(
      "Usage: node issue-project-link.mjs <https-origin> <admin-key-file> [port] [--configure-planner]",
    );
  }
  const adminKey = (await readFile(adminKeyFile, "utf8")).trim();
  const response = await fetch(`http://127.0.0.1:${port}/team-api/v1/project-setup`, {
    method: "POST",
    headers: { Authorization: `Bearer ${adminKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(scope === "--configure-planner" ? { configurePlanner: true } : {}),
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status !== 201) throw new Error(`Team server returned HTTP ${response.status}`);
  const { code } = await response.json();
  if (typeof code !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(code))
    throw new Error("The team service did not return a valid setup code");
  url.pathname = "/team/";
  url.searchParams.set("setup", code);
  process.stdout.write(`${url.href}\n`);
}

try {
  await issue();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Could not issue the project link");
  process.exitCode = 1;
}
