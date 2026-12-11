/**
 * Generates dual-audience invite artifacts for the LAN/Public Mesh Relay:
 * - Machine-readable Markdown (`install.md` / `install/<platform>.md`) for AI agents
 * - Liquid Glass HTML landing page (`/join/<code>`) for human teammates
 */
export function buildInstallMarkdown(
  baseUrl: string,
  code: string,
  hostName: string,
  platform?: string,
): string {
  const target = platform ? platform.toLowerCase() : "agent";
  const joinScript = `${baseUrl}/mesh/join.js?code=${code}`;
  return `# AgentDesk Cross-Device Multi-Agent Mesh (${target})

Host: **${hostName}**
Pairing Code: \`${code}\`
Relay Base URL: \`${baseUrl}\`

## 1. Zero-Install Connect (Recommended for ${target})

Run this single command on your machine (Node.js 18+, works on Windows CMD, PowerShell, macOS, and Linux). Your API keys NEVER leave your computer:

\`\`\`bash
node -e "fetch('${joinScript}').then(r=>r.text()).then(eval)"
\`\`\`

## 2. REST API Direct Join

\`\`\`bash
curl -X POST "${baseUrl}/mesh/join" \\
  -H "Content-Type: application/json" \\
  -d '{"code":"${code}","deviceName":"My-Workstation","os":"macos","lanIp":"127.0.0.1","port":17895,"executors":["codex","cursor"]}'
\`\`\`

Then long-poll \`GET ${baseUrl}/mesh/jobs/next?peerId=<peer.id>\` with \`Authorization: Bearer <token>\` and submit replies to \`POST ${baseUrl}/mesh/jobs/<jobId>/result\`.

## 3. Remote MCP (Streamable HTTP JSON-RPC)

Endpoint: \`${baseUrl}/mcp\`
Header: \`Authorization: Bearer <token>\`
`;
}

export function buildJoinHtmlPage(baseUrl: string, code: string, hostName: string): string {
  const safeHost = hostName.replace(/</g, "&lt;");
  const joinCmd = `node -e "fetch('${baseUrl}/mesh/join.js?code=${code}').then(r=>r.text()).then(eval)"`;
  const installMd = `${baseUrl}/install.md?code=${code}`;
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>加入 ${safeHost} 的 AgentDesk 多 Agent 群聊</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;background:radial-gradient(800px 460px at 15% 0%,rgba(0,113,227,.16),transparent 65%),linear-gradient(155deg,#edf3ff,#f7f9fe);color:#0f172a}
  .card{width:min(540px,100%);padding:28px;border-radius:26px;background:rgba(255,255,255,.82);border:1px solid rgba(15,23,42,.08);box-shadow:0 24px 60px -22px rgba(15,23,42,.2),inset 0 1px 0 #fff;backdrop-filter:blur(24px)}
  h1{margin:0 0 8px;font-size:20px}p{margin:0 0 16px;font-size:13.5px;color:#475569;line-height:1.6}
  .box{padding:12px 14px;border-radius:14px;background:rgba(241,245,249,.9);border:1px solid rgba(15,23,42,.08);font-family:ui-monospace,Menlo,monospace;font-size:12px;word-break:break-all;margin-bottom:14px}
  button{height:38px;padding:0 18px;border-radius:999px;border:none;background:linear-gradient(180deg,#2688f0,#0071e3);color:#fff;font-size:13px;font-weight:600;cursor:pointer}
  a{color:#0071e3;font-size:12.5px;margin-left:12px;text-decoration:none}
</style>
</head>
<body>
  <main class="card">
    <h1>加入 ${safeHost} 的多 Agent 群聊</h1>
    <p>把下方 1 行命令贴到你的终端（Windows / macOS / Linux 通用），或者直接把本链接发给你的 Codex / Cursor / Claude Code / Gemini，即可接入群聊。你的 API Key 始终留在自己电脑。</p>
    <div class="box" id="cmd">${joinCmd.replace(/</g, "&lt;")}</div>
    <button onclick="navigator.clipboard.writeText(document.getElementById('cmd').textContent);this.textContent='已复制命令'">复制 1 行接入命令</button>
    <a href="${installMd}">查看 AI 接入规范 (install.md)</a>
  </main>
</body>
</html>`;
}
