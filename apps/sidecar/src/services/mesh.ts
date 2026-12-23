import crypto from "node:crypto";
import dgram from "node:dgram";
import os from "node:os";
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
import { MeshJobQueue, type MeshJobPayload, type MeshJobResultInput } from "./mesh-job-queue";
import {
  detectLanIp,
  detectLocalExecutors,
  detectOs,
  generateSixDigitCode,
  timingSafeEquals,
} from "./mesh-net";
import { MeshRelayServer } from "./mesh-relay";

export type { MeshJobPayload, MeshJobResultInput };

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

export class MeshService {
  private readonly nodeId = crypto.randomUUID();
  private readonly hostName = os.hostname();
  private readonly osKind = detectOs();
  private readonly localExecutors = detectLocalExecutors();
  private readonly port: number;
  private code = generateSixDigitCode();
  private customPublicUrl: string | undefined;
  private readonly peers = new Map<string, MeshPeer>();
  private readonly peerTokens = new Map<string, string>();
  private readonly jobs = new MeshJobQueue();
  private readonly joinListeners = new Set<(peer: MeshPeer) => void | Promise<void>>();
  private readonly relay: MeshRelayServer;
  private socket: dgram.Socket | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(port: number) {
    this.port = port;
    this.relay = new MeshRelayServer(this);
    // Skip UDP LAN broadcast timers & LAN HTTP relay under Vitest so tests stay deterministic.
    if (
      !process.env.VITEST &&
      process.env.NODE_ENV !== "test" &&
      process.env.AGENTDESK_DISABLE_MESH !== "1"
    ) {
      this.startLanBeacon();
      this.relay.start();
    }
  }

  get lanIp(): string {
    return detectLanIp();
  }

  get hostDisplayName(): string {
    return this.hostName;
  }

  get publicBaseUrl(): string | undefined {
    return this.customPublicUrl;
  }

  setPublicUrl(raw: string): MeshSessionInfo {
    const trimmed = raw.trim().replace(/\/+$/, "");
    if (!trimmed) {
      this.customPublicUrl = undefined;
      return this.status();
    }
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new AppError(ErrorCode.BadRequest, "公网中继地址必须以 http:// 或 https:// 开头。");
    }
    this.customPublicUrl = parsed.origin;
    return this.status();
  }

  onPeerJoined(listener: (peer: MeshPeer) => void | Promise<void>): void {
    this.joinListeners.add(listener);
  }

  verifyPairingCode(code: string): boolean {
    const normalized = code.replace(/\D/g, "");
    return normalized.length === 6 && timingSafeEquals(normalized, this.code);
  }

  verifyPeerToken(peerId: string, token: string): boolean {
    const expected = this.peerTokens.get(peerId);
    if (!expected || !token) return false;
    return timingSafeEquals(token, expected);
  }

  isPeerConnected(peerId: string): boolean {
    const peer = this.peers.get(peerId);
    return peer?.status === "connected";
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
    const relayPort = this.relay.port;
    const baseUrl = this.customPublicUrl ?? `http://${lanIp}:${relayPort}`;
    const joinScriptUrl = `${baseUrl}/mesh/join.js?code=${this.code}`;
    return {
      code: this.code,
      pairingCode: `${this.code.slice(0, 3)}-${this.code.slice(3)}`,
      hostName: this.hostName,
      os: this.osKind,
      lanIp,
      port: relayPort,
      publicUrl: this.customPublicUrl,
      inviteUrl: `${baseUrl}/join/${this.code}`,
      installUrl: `${baseUrl}/install.md?code=${this.code}`,
      mcpUrl: `${baseUrl}/mcp`,
      joinCommand: `node -e "fetch('${joinScriptUrl}').then(r=>r.text()).then(eval)"`,
      joinUrl: joinScriptUrl,
      localExecutors: this.localExecutors,
      peers: [...this.peers.values()],
    };
  }

  refreshCode(): MeshSessionInfo {
    this.code = generateSixDigitCode();
    return this.status();
  }

  join(input: MeshJoinInput): MeshJoinResult {
    if (!this.verifyPairingCode(input.code)) {
      throw new AppError(ErrorCode.Unauthorized, "加入口令无效或已刷新，请核对 6 位数字口令。");
    }
    // Reuse existing peer id if the same deviceName reconnects.
    const existing = [...this.peers.values()].find((p) => p.name === input.deviceName);
    const id = existing?.id ?? `peer-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const token = crypto.randomBytes(24).toString("hex");
    const peer: MeshPeer = {
      id,
      name: input.deviceName,
      os: input.os,
      lanIp: input.lanIp,
      port: input.port,
      latencyMs: 3,
      executors: input.executors,
      status: "connected",
      connectedAt: existing?.connectedAt ?? now,
      lastSeenAt: now,
    };
    this.peers.set(id, peer);
    this.peerTokens.set(id, token);
    for (const listener of this.joinListeners) {
      void Promise.resolve(listener(peer)).catch(() => {});
    }
    return {
      peer,
      token,
      hostName: this.hostName,
    };
  }

  pollNextJob(peerId: string, timeoutMs: number): Promise<MeshJobPayload | null> {
    const peer = this.peers.get(peerId);
    if (peer) peer.lastSeenAt = new Date().toISOString();
    return this.jobs.pollNext(peerId, timeoutMs);
  }

  dispatchJob(
    peerId: string,
    input: Omit<MeshJobPayload, "jobId" | "peerId">,
    signal: AbortSignal,
  ): Promise<{ text: string }> {
    if (!this.isPeerConnected(peerId)) {
      return Promise.reject(
        new AppError(ErrorCode.ProviderUnavailable, "远端设备当前未在线，请先在对方终端保持接入。"),
      );
    }
    return this.jobs.dispatch(peerId, input, signal);
  }

  submitJobResult(jobId: string, token: string, body: MeshJobResultInput): boolean {
    return this.jobs.submitResult(jobId, (peerId) => this.verifyPeerToken(peerId, token), body);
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
    for (const listener of this.joinListeners) {
      void Promise.resolve(listener(updated)).catch(() => {});
    }
    return updated;
  }

  disconnectPeer(id: string): void {
    this.peers.delete(id);
    this.peerTokens.delete(id);
    this.jobs.clearPeer(id);
  }

  close() {
    this.stopLanBeacon();
    this.relay.close();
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
