import { spawn } from "node:child_process";
import { providerFailure } from "./chat-diagnostics.js";
import { tmpdir } from "node:os";

// The config selects the executable. User-provided chat text is passed only through stdin.
export function runProcess(
  command: string,
  args: string[],
  input: string,
  signal: AbortSignal,
  limit = 16_384,
  cwd = tmpdir(),
  options: {
    captureHelp?: boolean;
    classifyFailure?: boolean;
    isolatedHome?: boolean;
    providerEnv?: NodeJS.ProcessEnv;
  } = {},
): Promise<{ code: number | null; output: string; failure?: ReturnType<typeof providerFailure> }> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const { captureHelp, classifyFailure } = options;
    const env = Object.fromEntries(
      ["PATH", "HOME", "USERPROFILE", "SystemRoot", "TEMP", "TMP", "TMPDIR", "LANG"].map((name) => [
        name,
        process.env[name],
      ]),
    );
    if (options.isolatedHome) {
      env.HOME = cwd;
      env.USERPROFILE = cwd;
      env.XDG_CONFIG_HOME = cwd;
      env.APPDATA = cwd;
      env.LOCALAPPDATA = cwd;
      Object.assign(env, options.providerEnv);
    }
    const child = spawn(command, args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", captureHelp || classifyFailure ? "pipe" : "ignore"],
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
    let diagnostic = "";
    if (classifyFailure && !captureHelp)
      child.stderr?.on("data", (chunk: Buffer) => {
        diagnostic = (diagnostic + chunk.toString("utf8")).slice(-8192);
      });
    child.on("error", () => {
      failed = true;
    });
    child.once("close", (code) => {
      signal.removeEventListener("abort", cancel);
      if (failed || signal.aborted) reject(new Error("CHAT_ADAPTER_FAILED"));
      else {
        const output = Buffer.concat(chunks).toString("utf8").trim();
        resolve({
          code,
          output,
          ...(classifyFailure &&
            code !== 0 && { failure: providerFailure(diagnostic + " " + output) }),
        });
      }
    });
    child.stdin!.end(input);
  });
}
