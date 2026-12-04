import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { CliValues } from "./args.js";
import { cliTranslation } from "./i18n/i18n.js";

export async function logs(
  home: string,
  { lines = "80", follow = false }: Pick<CliValues, "lines" | "follow"> = {},
) {
  const file = join(home, "daemon.log");
  if (!existsSync(file)) {
    console.info(cliTranslation("diagnostics").catalog.noDaemonLog);
    return;
  }
  const initialSize = statSync(file).size;
  const fd = openSync(file, "r");
  try {
    const bytes = Buffer.alloc(Math.min(initialSize, 256 * 1024));
    const count = readSync(fd, bytes, 0, bytes.length, Math.max(0, initialSize - bytes.length));
    const text = bytes
      .subarray(0, count)
      .toString("utf8")
      .trimEnd()
      .split(/\r?\n/)
      .slice(-Number(lines))
      .join("\n");
    if (text) process.stdout.write(`${text}\n`);
  } finally {
    closeSync(fd);
  }
  if (!follow) return;
  let position = initialSize;
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    while (!controller.signal.aborted) {
      await delay(400, undefined, { signal: controller.signal });
      const size = statSync(file).size;
      if (size < position) position = 0;
      if (size === position) continue;
      const fd = openSync(file, "r");
      try {
        const bytes = Buffer.alloc(Math.min(size - position, 256 * 1024));
        const count = readSync(fd, bytes, 0, bytes.length, position);
        position += count;
        process.stdout.write(bytes.subarray(0, count));
      } finally {
        closeSync(fd);
      }
    }
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}
