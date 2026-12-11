import crypto from "node:crypto";
import dgram from "node:dgram";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AppError,
  ErrorCode,
  type MeshDeviceOs,
  type MeshExecutorKind,
  type MeshJoinInput,
  type MeshJoinResult,
  type MeshPeer,
  type MeshSessionInfo,
} from "@agentdesk/shared";

const MESH_UDP_PORT = 17899;
const BEACON_INTERVAL_MS = 5_000;
const PEER_TTL_MS = 20_000;

interface BeaconPayload {
  magic: "agentdesk-mesh-v1";
  id: string;
  name: string;
  os: MeshDeviceOs;
  port: number;
  executors: MeshExecutorKind[];
  sentAt: number;
}

function detectOs(): MeshDeviceOs {
  if (process.platform === "darwin") return "macos";
  if (process.platform === "win32") return "windows";
  return "linux";
}

function detectLanIp(): string {
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === "IPv4" && !entry.internal) {
        return entry.address;
      }
    }
  }
  return "127.0.0.1";
}

function hasBinaryInPath(binNames: readonly string[]): boolean {
  const pathEnv = process.env.PATH ?? "";
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const exts = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];
  for (const dir of dirs) {
    for (const bin of binNames) {
      for (const ext of exts) {
        if (fs.existsSync(path.join(dir, `${bin}${ext}`))) return true;
      }
    }
  }
  return false;
}

function detectLocalExecutors(): MeshExecutorKind[] {
  const found: MeshExecutorKind[] = [];
  if (hasBinaryInPath(["claude"])) found.push("claude-code");
  if (hasBinaryInPath(["codex"])) found.push("codex");
  if (hasBinaryInPath(["cursor", "agent"])) found.push("cursor");
  if (hasBinaryInPath(["gemini"])) found.push("gemini");
  return found.length > 0 ? found : ["orchestrator"];
}

function generateSixDigitCode(): string {
  return String(crypto.randomInt(100000, 999999));
}

function timingSafeEquals(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export class MeshService {
  private readonly nodeId = crypto.randomUUID();
  private readonly hostName = os.hostname();
  private readonly osKind = detectOs();
  private readonly localExecutors = detectLocalExecutors();
  private readonly port: number;
  private code = generateSixDigitCode();
  private readonly peers = new Map<string, MeshPeer>();
  private socket: dgram.Socket | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(port: number) {
    this.port = port;
    // Skip UDP LAN broadcast timers under Vitest so fake-timer assertions remain deterministic.
    if (!process.env.VITEST && process.env.NODE_ENV !== "test") {
      this.startLanBeacon();
    }
  }

  private startLanBeacon() {
    try {
      const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
      sock.on("error", () => {
        // Degrade gracefully when LAN UDP broadcast is restricted by OS firewall.
        this.stopLanBeacon();
      });
      sock.on("message", (msg, rinfo) => {
        this.handleBeacon(msg, rinfo.address);
      });
      sock.bind(MESH_UDP_PORT, () => {
        try {
          sock.setBroadcast(true);
          this.sendBeacon();
          this.timer = setInterval(() => this.sendBeacon(), BEACON_INTERVAL_MS);
          this.timer.unref();
        } catch {
          this.stopLanBeacon();
        }
      });
      this.socket = sock;
    } catch {
      this.stopLanBeacon();
    }
  }

  private sendBeacon() {
    if (!this.socket) return;
    const payload: BeaconPayload = {
      magic: "agentdesk-mesh-v1",
      id: this.nodeId,
      name: this.hostName,
      os: this.osKind,
      port: this.port,
      executors: this.localExecutors,
      sentAt: Date.now(),
    };
    const buf = Buffer.from(JSON.stringify(payload));
    this.socket.send(buf, 0, buf.length, MESH_UDP_PORT, "255.255.255.255", () => {
      // Ignore transient broadcast send errors on offline interfaces.
    });
  }

  private handleBeacon(raw: Buffer, remoteIp: string) {
    try {
      const data = JSON.parse(raw.toString("utf8")) as Partial<BeaconPayload>;
      if (data.magic !== "agentdesk-mesh-v1" || !data.id || data.id === this.nodeId) return;
      const existing = this.peers.get(data.id);
      const latencyMs = Math.max(
        1,
        Math.min(999, Math.abs(Date.now() - (data.sentAt ?? Date.now()))),
      );
      this.peers.set(data.id, {
        id: data.id,
        name: typeof data.name === "string" && data.name ? data.name : remoteIp,
        os: data.os === "windows" || data.os === "linux" ? data.os : "macos",
        lanIp: remoteIp,
        port: typeof data.port === "number" ? data.port : 17890,
        latencyMs,
        executors:
          Array.isArray(data.executors) && data.executors.length > 0
            ? data.executors
            : ["orchestrator"],
        status: existing?.status ?? "discovered",
        connectedAt: existing?.connectedAt,
        lastSeenAt: new Date().toISOString(),
      });
    } catch {
      // Ignore malformed UDP datagrams.
    }
  }

  private pruneStalePeers() {
    const cutoff = Date.now() - PEER_TTL_MS;
    for (const [id, peer] of this.peers.entries()) {
      if (peer.status === "discovered" && Date.parse(peer.lastSeenAt) < cutoff) {
        this.peers.delete(id);
      }
    }
  }

  status(): MeshSessionInfo {
    this.pruneStalePeers();
    const lanIp = detectLanIp();
    const hostUrl = `http://${lanIp}:${this.port}`;
    return {
      code: this.code,
      hostName: this.hostName,
      os: this.osKind,
      lanIp,
      port: this.port,
      joinCommand: `npx chuxin-agentdesk join ${this.code} --host ${hostUrl}`,
      joinUrl: `${hostUrl}/#/collaboration?meshCode=${this.code}`,
      localExecutors: this.localExecutors,
      peers: [...this.peers.values()],
    };
  }

  refreshCode(): MeshSessionInfo {
    this.code = generateSixDigitCode();
    return this.status();
  }

  join(input: MeshJoinInput): MeshJoinResult {
    const normalized = input.code.replace(/\D/g, "");
    if (!timingSafeEquals(normalized, this.code)) {
      throw new AppError(ErrorCode.Unauthorized, "加入口令无效或已刷新，请核对 6 位数字口令。");
    }
    const id = `peer-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const peer: MeshPeer = {
      id,
      name: input.deviceName,
      os: input.os,
      lanIp: input.lanIp,
      port: input.port,
      latencyMs: 3,
      executors: input.executors,
      status: "connected",
      connectedAt: now,
      lastSeenAt: now,
    };
    this.peers.set(id, peer);
    return {
      peer,
      token: crypto.randomBytes(24).toString("hex"),
      hostName: this.hostName,
    };
  }

  invitePeer(id: string): MeshPeer {
    const peer = this.peers.get(id);
    if (!peer) {
      throw new AppError(ErrorCode.NotFound, "未找到该局域网设备，请确认对方仍在线。");
    }
    const updated: MeshPeer = {
      ...peer,
      status: "connected",
      connectedAt: peer.connectedAt ?? new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
    };
    this.peers.set(id, updated);
    return updated;
  }

  disconnectPeer(id: string): void {
    this.peers.delete(id);
  }

  stopLanBeacon() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        // ignore
      }
      this.socket = null;
    }
  }
}
