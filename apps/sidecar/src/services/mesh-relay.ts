import http from "node:http";
import { AppError, MeshJoinInput } from "@agentdesk/shared";
import { buildInstallMarkdown, buildJoinHtmlPage } from "./mesh-invite-pages";
import { buildMeshRunnerScript } from "./mesh-runner-script";
import type { MeshJobPayload, MeshJobResultInput, MeshService } from "./mesh";

const DEFAULT_MESH_HTTP_PORT = 17895;
const MAX_BODY_BYTES = 512 * 1024;

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  });
  res.end(payload);
}

/**
 * Dedicated LAN-facing HTTP relay (0.0.0.0:17891) exposing ONLY pairing-code
 * and scoped mesh-token endpoints so main sidecar /api/* stays loopback-only.
 */
export class MeshRelayServer {
  private server: http.Server | null = null;
  private boundPort = DEFAULT_MESH_HTTP_PORT;

  constructor(private readonly mesh: MeshService) {}

  get port(): number {
    return this.boundPort;
  }

  start(): void {
    const server = http.createServer((req, res) => {
      void this.handle(req, res);
    });
    server.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE" && this.boundPort === DEFAULT_MESH_HTTP_PORT) {
        this.boundPort = 0;
        server.listen(0, "0.0.0.0");
      }
    });
    server.on("listening", () => {
      const addr = server.address();
      if (addr && typeof addr === "object") {
        this.boundPort = addr.port;
      }
    });
    server.listen(DEFAULT_MESH_HTTP_PORT, "0.0.0.0");
    this.server = server;
  }

  close(): void {
    if (!this.server) return;
    try {
      this.server.close();
      this.server.closeAllConnections();
    } catch {
      // ignore close errors
    }
    this.server = null;
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      });
      res.end();
      return;
    }

    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
    const pathname = url.pathname;

    try {
      if (req.method === "GET" && pathname === "/mesh/health") {
        sendJson(res, 200, { ok: true, port: this.boundPort });
        return;
      }

      const joinPageMatch = /^\/join\/([A-Za-z0-9-]+)$/.exec(pathname);
      if (req.method === "GET" && joinPageMatch) {
        const code = joinPageMatch[1] ?? "";
        if (!this.mesh.verifyPairingCode(code)) {
          sendJson(res, 401, { message: "邀请链接已失效或口令已刷新。" });
          return;
        }
        const proto = req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
        const hostHeader = req.headers.host || `${this.mesh.lanIp}:${this.boundPort}`;
        const baseUrl = this.mesh.publicBaseUrl ?? `${proto}://${hostHeader}`;
        const accept = (req.headers.accept ?? "").toLowerCase();
        const normalized = code.replace(/\D/g, "");
        if (accept.includes("text/markdown") || !accept.includes("text/html")) {
          const md = buildInstallMarkdown(baseUrl, normalized, this.mesh.hostDisplayName);
          res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8" });
          res.end(md);
          return;
        }
        const html = buildJoinHtmlPage(baseUrl, normalized, this.mesh.hostDisplayName);
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
        return;
      }

      const installMatch = /^\/install(?:\/([a-z0-9-]+))?\.md$/.exec(pathname);
      if (req.method === "GET" && installMatch) {
        const code = url.searchParams.get("code") ?? this.mesh.status().code;
        const proto = req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
        const hostHeader = req.headers.host || `${this.mesh.lanIp}:${this.boundPort}`;
        const baseUrl = this.mesh.publicBaseUrl ?? `${proto}://${hostHeader}`;
        const md = buildInstallMarkdown(
          baseUrl,
          code.replace(/\D/g, ""),
          this.mesh.hostDisplayName,
          installMatch[1],
        );
        res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8" });
        res.end(md);
        return;
      }

      if (req.method === "POST" && pathname === "/mcp") {
        const body = (await readJsonBody(req)) as { id?: unknown; method?: string };
        const method = body.method ?? "";
        if (method === "initialize") {
          sendJson(res, 200, {
            jsonrpc: "2.0",
            id: body.id ?? 1,
            result: {
              protocolVersion: "2024-11-05",
              serverInfo: { name: "agentdesk-mesh", version: "1.0.0" },
              capabilities: { tools: {} },
            },
          });
          return;
        }
        if (method === "tools/list") {
          sendJson(res, 200, {
            jsonrpc: "2.0",
            id: body.id ?? 1,
            result: {
              tools: [
                {
                  name: "mesh_status",
                  description: "Inspect connected cross-device peers and active room relay info.",
                  inputSchema: { type: "object", properties: {} },
                },
              ],
            },
          });
          return;
        }
        sendJson(res, 200, {
          jsonrpc: "2.0",
          id: body.id ?? 1,
          result: {
            content: [{ type: "text", text: JSON.stringify(this.mesh.status()) }],
          },
        });
        return;
      }

      if (req.method === "GET" && pathname === "/mesh/join.js") {
        const code = url.searchParams.get("code") ?? "";
        if (!this.mesh.verifyPairingCode(code)) {
          sendJson(res, 401, { message: "加入口令无效或已刷新，请核对 6 位数字口令。" });
          return;
        }
        const hostHeader = req.headers.host || `${this.mesh.lanIp}:${this.boundPort}`;
        const script = buildMeshRunnerScript(`http://${hostHeader}`, code.replace(/\D/g, ""));
        res.writeHead(200, {
          "Content-Type": "application/javascript; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(script);
        return;
      }

      if (req.method === "POST" && pathname === "/mesh/join") {
        const body = await readJsonBody(req);
        const parsed = MeshJoinInput.parse(body);
        const result = this.mesh.join(parsed);
        sendJson(res, 201, result);
        return;
      }

      if (req.method === "GET" && pathname === "/mesh/jobs/next") {
        const peerId = url.searchParams.get("peerId") ?? "";
        const token = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "").trim();
        if (!this.mesh.verifyPeerToken(peerId, token)) {
          sendJson(res, 401, { message: "Invalid mesh peer token" });
          return;
        }
        const job: MeshJobPayload | null = await this.mesh.pollNextJob(peerId, 25_000);
        if (!job) {
          res.writeHead(204);
          res.end();
          return;
        }
        sendJson(res, 200, job);
        return;
      }

      const resultMatch = /^\/mesh\/jobs\/([^/]+)\/result$/.exec(pathname);
      if (req.method === "POST" && resultMatch) {
        const jobId = decodeURIComponent(resultMatch[1] ?? "");
        const token = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "").trim();
        const body = (await readJsonBody(req)) as MeshJobResultInput;
        const ok = this.mesh.submitJobResult(jobId, token, body);
        if (!ok) {
          sendJson(res, 404, { message: "Job not found or unauthorized" });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      sendJson(res, 404, { message: "Not found" });
    } catch (error) {
      if (error instanceof AppError) {
        sendJson(res, 401, { message: error.message });
        return;
      }
      sendJson(res, 400, {
        message: error instanceof Error ? error.message : "Bad request",
      });
    }
  }
}
