import { execFile, spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { cliTranslation } from "../i18n/i18n.js";

/** Keep the terminal attached for interactive agents and pipe output only when sharing is enabled. */
export function runTeamProcess(
  command: string,
  args: string[],
  cwd: string,
  signal: AbortSignal,
  output?: (text: string) => void,
  options?: { requireExitCode: boolean },
): Promise<number> {
  const { catalog } = cliTranslation("team-command");
  signal.throwIfAborted();
  return new Promise((resolveResult, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: output ? ["inherit", "pipe", "pipe"] : "inherit",
      shell: false,
      windowsHide: true,
      // A detached CLI can receive SIGTTIN when it reads approval input on Unix.
      detached: false,
    });
    const tails: Array<() => void> = [];
    if (output)
      for (const [stream, destination] of [
        [child.stdout, process.stdout],
        [child.stderr, process.stderr],
      ] as const) {
        const decoder = new StringDecoder("utf8");
        let buffer = "",
          privateKey = false,
          discarding = false;
        const publish = (line: string) => {
          if (/-----BEGIN .*PRIVATE KEY-----/.test(line)) privateKey = true;
          if (privateKey) output(catalog.privateKeyRedacted);
          else output(line);
          if (/-----END .*PRIVATE KEY-----/.test(line)) privateKey = false;
        };
        stream?.on("data", (chunk: Buffer) => {
          destination.write(chunk);
          buffer += decoder.write(chunk);
          let newline: number;
          while ((newline = buffer.indexOf("\n")) !== -1) {
            const line = buffer.slice(0, newline);
            buffer = buffer.slice(newline + 1);
            if (!discarding && line.length <= 16000) publish(line);
            else output(catalog.longOutputOmitted);
            discarding = false;
          }
          if (buffer.length > 16000) {
            buffer = "";
            discarding = true;
          }
        });
        tails.push(() => {
          buffer += decoder.end();
          if (buffer && !discarding) publish(buffer);
        });
      }
    let stopping: Promise<void> | undefined;
    const stop = () => {
      if (!child.pid || stopping) return;
      const pid = child.pid;
      stopping =
        process.platform === "win32"
          ? new Promise<void>((done) => {
              execFile(
                "taskkill.exe",
                ["/PID", String(pid), "/T", "/F"],
                { windowsHide: true },
                () => done(),
              );
            })
          : new Promise<void>((done, rejectStop) => {
              execFile("ps", ["-eo", "pid=,ppid="], { encoding: "utf8" }, (error, stdout) => {
                const pids = new Set([pid]);
                if (!error) {
                  const entries = stdout
                    .trim()
                    .split("\n")
                    .map((line) => line.trim().split(/\s+/).map(Number));
                  for (let changed = true; changed;) {
                    changed = false;
                    for (const [childPid, parentPid] of entries)
                      if (childPid && parentPid && pids.has(parentPid) && !pids.has(childPid)) {
                        pids.add(childPid);
                        changed = true;
                      }
                  }
                }
                try {
                  for (const target of [...pids].reverse()) {
                    try {
                      process.kill(target, "SIGKILL");
                    } catch (killError) {
                      if ((killError as NodeJS.ErrnoException).code !== "ESRCH") throw killError;
                    }
                  }
                  done();
                } catch (killError) {
                  rejectStop(killError);
                }
              });
            });
    };
    signal.addEventListener("abort", stop, { once: true });
    child.once("error", () => {
      signal.removeEventListener("abort", stop);
      reject(new Error(catalog.processLaunchFailed));
    });
    child.once("close", (code) => {
      for (const finish of tails) finish();
      signal.removeEventListener("abort", stop);
      void (stopping ?? Promise.resolve()).then(() => {
        if (options?.requireExitCode && code === null && !signal.aborted) {
          reject(new Error(catalog.checkInterrupted));
          return;
        }
        resolveResult(signal.aborted ? 1 : (code ?? 1));
      }, reject);
    });
    if (signal.aborted) stop();
  });
}
