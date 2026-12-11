/**
 * Generates a standalone, zero-dependency Node.js Mesh Agent runner script
 * served directly from the host's LAN Mesh Relay so any Windows, macOS, or
 * Linux teammate can join a multi-Agent group chat in one command without npm.
 */
export function buildMeshRunnerScript(hostUrl: string, pairingCode: string): string {
  const safeHost = JSON.stringify(hostUrl);
  const safeCode = JSON.stringify(pairingCode);
  return `
(async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { spawn } = require("node:child_process");

  const HOST = ${safeHost};
  const CODE = ${safeCode};

  function detectOs() {
    if (process.platform === "darwin") return "macos";
    if (process.platform === "win32") return "windows";
    return "linux";
  }

  function findBinary(names) {
    const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
    const exts = process.platform === "win32" ? ["", ".cmd", ".exe", ".bat"] : [""];
    for (const dir of dirs) {
      for (const name of names) {
        for (const ext of exts) {
          const full = path.join(dir, name + ext);
          if (fs.existsSync(full)) return name;
        }
      }
    }
    return null;
  }

  function detectLanIp() {
    const ifaces = os.networkInterfaces();
    for (const entries of Object.values(ifaces)) {
      if (!entries) continue;
      for (const entry of entries) {
        if (entry.family === "IPv4" && !entry.internal) return entry.address;
      }
    }
    return "127.0.0.1";
  }

  const cliMap = {
    codex: findBinary(["codex"]),
    "claude-code": findBinary(["claude"]),
    cursor: findBinary(["agent", "cursor-agent", "cursor"]),
    gemini: findBinary(["gemini"]),
  };
  const executors = Object.entries(cliMap)
    .filter(([, bin]) => Boolean(bin))
    .map(([kind]) => kind);
  if (executors.length === 0) executors.push("orchestrator");

  console.log("\\n[AgentDesk Mesh] 正在连接主机 " + HOST + " ...");
  const joinRes = await fetch(HOST + "/mesh/join", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code: CODE,
      deviceName: os.hostname(),
      os: detectOs(),
      lanIp: detectLanIp(),
      port: 17895,
      executors,
    }),
  });
  const joinData = await joinRes.json().catch(() => ({}));
  if (!joinRes.ok) {
    console.error("[AgentDesk Mesh] 加入失败:", joinData.message || joinRes.statusText);
    process.exit(1);
  }

  const peerId = joinData.peer.id;
  const token = joinData.token;
  console.log("==========================================================");
  console.log("  AgentDesk 跨设备多 Agent 群聊已直连！");
  console.log("  主机名称: " + joinData.hostName);
  console.log("  本机设备: " + joinData.peer.name + " (" + joinData.peer.os + ")");
  console.log("  已挂载 Agent: " + executors.join(", "));
  console.log("  当前工作目录: " + process.cwd());
  console.log("  API Key 始终保留在本机，等待群聊派发任务... (Ctrl+C 退出)");
  console.log("==========================================================\\n");

  function runCli(executor, promptText) {
    return new Promise((resolve) => {
      let cmd = null;
      let args = [];
      let useStdin = true;
      if (executor === "codex" && cliMap.codex) {
        cmd = cliMap.codex;
        args = ["exec", "--skip-git-repo-check", "-"];
      } else if (executor === "claude-code" && cliMap["claude-code"]) {
        cmd = cliMap["claude-code"];
        args = ["-p"];
      } else if (executor === "gemini" && cliMap.gemini) {
        cmd = cliMap.gemini;
        args = ["-p", promptText];
        useStdin = false;
      } else if (executor === "cursor" && cliMap.cursor) {
        cmd = cliMap.cursor;
        args = ["-p", promptText];
        useStdin = false;
      } else {
        resolve({
          text:
            "[" +
            os.hostname() +
            "] 已收到群聊任务，但本机未检测到 " +
            executor +
            " CLI。请先安装对应 CLI 或在当前目录配置后重试。",
        });
        return;
      }

      const child = spawn(cmd, args, {
        cwd: process.cwd(),
        shell: process.platform === "win32",
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, FORCE_COLOR: "0" },
      });

      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        try {
          child.kill("SIGTERM");
        } catch {}
        resolve({ error: "远端 Agent 执行超时 (150s)" });
      }, 150000);

      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString("utf8");
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString("utf8");
      });
      child.on("error", (err) => {
        clearTimeout(timer);
        resolve({ error: "启动 " + cmd + " 失败: " + err.message });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        const text = stdout.trim() || stderr.trim();
        if (code !== 0 && !stdout.trim()) {
          resolve({ error: cmd + " 退出码 " + code + (text ? ": " + text.slice(0, 600) : "") });
        } else {
          resolve({ text: text || "[" + os.hostname() + "] 执行完成（无文本输出）。" });
        }
      });

      if (useStdin) {
        child.stdin.write(promptText);
        child.stdin.end();
      } else {
        child.stdin.end();
      }
    });
  }

  let running = true;
  process.on("SIGINT", () => {
    running = false;
    console.log("\\n[AgentDesk Mesh] 已断开跨设备群聊连接。");
    process.exit(0);
  });

  while (running) {
    try {
      const res = await fetch(
        HOST + "/mesh/jobs/next?peerId=" + encodeURIComponent(peerId),
        { headers: { Authorization: "Bearer " + token } },
      );
      if (res.status === 204) continue;
      if (res.status === 401 || res.status === 404) {
        console.error("[AgentDesk Mesh] 主机已断开或会话失效，正在退出。");
        break;
      }
      if (!res.ok) {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      const job = await res.json();
      console.log(
        "[群聊任务] #" + job.roomName + " · " + job.agentName + " (" + job.executor + ") 开始思考...",
      );
      const fullPrompt = job.context + "\\n\\n当前用户需求：\\n" + job.prompt;
      const result = await runCli(job.executor, fullPrompt);
      await fetch(HOST + "/mesh/jobs/" + encodeURIComponent(job.jobId) + "/result", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify(result),
      });
      console.log(
        "[群聊任务] #" +
          job.roomName +
          " · " +
          job.agentName +
          (result.error ? " 执行异常: " + result.error : " 已回传结论 (" + result.text.length + " 字)"),
      );
    } catch (err) {
      await new Promise((r) => setTimeout(r, 2500));
    }
  }
})();
`;
}
