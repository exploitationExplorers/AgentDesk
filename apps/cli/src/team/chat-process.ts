import { spawn } from "node:child_process";
import { tmpdir } from "node:os";

// The config selects the executable. User-provided chat text is passed only through stdin.
export function runProcess(
  command: string,
  args: string[],
  input: string,
  signal: AbortSignal,
  limit = 16_384,
  cwd = tmpdir(),
  captureHelp = false,
): Promise<{ code: number | null; output: string }> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const env = Object.fromEntries(
      ["PATH", "HOME", "USERPROFILE", "SystemRoot", "TEMP", "TMP", "TMPDIR", "LANG"].map((name) => [
        name,
        process.env[name],
      ]),
    );
    const child = spawn(command, args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", captureHelp ? "pipe" : "ignore"],
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let failed = false;
    const cancel = () => {
      failed = true;
      if (!child.pid) return;
      try {
        if (process.platform === "win32") child.kill("SIGKILL");
        else process.kill(-child.pid, "SIGKILL");
      } catch {
        /* The process can exit before its close event arrives. */
      }
    };
    signal.addEventListener("abort", cancel, { once: true });
    child.stdin!.on("error", cancel);
    const collect = (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) cancel();
      else chunks.push(chunk);
    };
    child.stdout!.on("data", collect);
    if (captureHelp) child.stderr?.on("data", collect);
    child.on("error", () => {
      failed = true;
    });
    child.once("close", (code) => {
      signal.removeEventListener("abort", cancel);
      if (failed || signal.aborted) reject(new Error("CHAT_ADAPTER_FAILED"));
      else resolve({ code, output: Buffer.concat(chunks).toString("utf8").trim() });
    });
    child.stdin!.end(input);
  });
}
