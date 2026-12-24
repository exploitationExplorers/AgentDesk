import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  AppError,
  ErrorCode,
  TeamLocalConnectInput,
  TeamSession,
  type TeamLocalAgentProvider,
  type TeamLocalManagedAgent,
} from "@agentdesk/shared";
import {
  createDefaultLocalAgentLauncher,
  detectLocalAgentProviders,
  isPresetBinaryAvailable,
  saveIsolatedTeamConnection,
  validateTeamServerOrigin,
  type LocalAgentLauncher,
  type ManagedChildHandle,
} from "./team-local-agent-launcher";

export type { LocalAgentLauncher, ManagedChildHandle } from "./team-local-agent-launcher";

const PairTicket = z.object({
  code: z.string().min(16).max(256),
  expiresAt: z.iso.datetime(),
});

interface ManagedEntry {
  info: TeamLocalManagedAgent;
  handle?: ManagedChildHandle;
  stopping: boolean;
}

/**
 * Desktop-only local Agent lifecycle manager.
 * Never mounted on the public standalone team server (`team-app.ts`).
 */
export class TeamLocalAgentManager {
  private readonly managed = new Map<string, ManagedEntry>();
  private readonly launcher: LocalAgentLauncher;
  private readonly customLauncher: boolean;

  constructor(
    private readonly dataDir: string,
    shutdownSignal: AbortSignal,
    launcher?: LocalAgentLauncher,
  ) {
    this.customLauncher = Boolean(launcher);
    this.launcher = launcher ?? createDefaultLocalAgentLauncher();
    shutdownSignal.addEventListener("abort", () => this.stopAll(), { once: true });
  }

  detectProviders(): TeamLocalAgentProvider[] {
    return detectLocalAgentProviders();
  }

  list(roomId?: string): TeamLocalManagedAgent[] {
    const items = [...this.managed.values()].map((entry) => ({ ...entry.info }));
    return roomId ? items.filter((item) => item.roomId === roomId) : items;
  }

  async connect(raw: unknown, signal?: AbortSignal): Promise<TeamLocalManagedAgent> {
    const input = TeamLocalConnectInput.parse(raw);
    const origin = validateTeamServerOrigin(input.serverUrl);
    if (!this.customLauncher && !isPresetBinaryAvailable(input.preset)) {
      throw new AppError(ErrorCode.ProviderUnavailable, "TEAM_LOCAL_PROVIDER_UNAVAILABLE");
    }
    const timeout = AbortSignal.timeout(15_000);
    const reqSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

    // Issue a single-use pairing code with the user's in-memory session token; never persist it.
    const ticketRes = await fetch(`${origin}/team-api/v1/pairing-code`, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${input.sessionToken}`,
      },
      body: "{}",
      signal: reqSignal,
    });
    if (!ticketRes.ok) {
      throw new AppError(
        ticketRes.status === 401 || ticketRes.status === 403
          ? ErrorCode.Forbidden
          : ErrorCode.Conflict,
        `TEAM_PAIR_TICKET_FAILED (${ticketRes.status})`,
      );
    }
    const ticket = PairTicket.parse(await ticketRes.json());

    const pairRes = await fetch(`${origin}/team-api/v1/pair`, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: ticket.code, name: input.name }),
      signal: reqSignal,
    });
    if (!pairRes.ok) {
      throw new AppError(ErrorCode.Conflict, `TEAM_PAIR_FAILED (${pairRes.status})`);
    }
    const session = TeamSession.parse(await pairRes.json());
    const connectionId = session.connectionId ?? randomUUID();

    const isolatedHome = saveIsolatedTeamConnection(this.dataDir, session.room.id, connectionId, {
      server: origin,
      token: session.token,
      roomId: session.room.id,
      memberId: session.member.id,
      connectionId,
    });

    const info: TeamLocalManagedAgent = {
      connectionId,
      roomId: session.room.id,
      memberId: session.member.id,
      preset: input.preset,
      name: input.name,
      status: "starting",
      startedAt: new Date().toISOString(),
    };
    const entry: ManagedEntry = { info, stopping: false };
    this.managed.set(connectionId, entry);

    try {
      const handle = this.launcher({ preset: input.preset, dataDir: isolatedHome });
      entry.handle = handle;
      handle.onStdoutLine(() => {
        if (entry.info.status === "starting") entry.info.status = "listening";
      });
      handle.onStderrLine((line) => {
        const sanitized = line
          .replaceAll(session.token, "[redacted]")
          .replaceAll(input.sessionToken, "[redacted]")
          .slice(0, 200);
        entry.info.lastError = sanitized;
      });
      handle.onExit((code) => {
        entry.handle = undefined;
        if (entry.stopping || code === 0) {
          entry.info.status = "stopped";
        } else {
          entry.info.status = "error";
          entry.info.lastError ??= `Exited (${code ?? "signal"})`;
        }
      });
    } catch (error) {
      entry.info.status = "error";
      entry.info.lastError = error instanceof Error ? error.message.slice(0, 200) : "Launch failed";
      throw error;
    }

    return { ...entry.info };
  }

  stop(connectionId: string): { ok: boolean } {
    const entry = this.managed.get(connectionId);
    if (!entry) throw new AppError(ErrorCode.NotFound, "TEAM_LOCAL_AGENT_NOT_FOUND");
    entry.stopping = true;
    entry.info.status = "stopped";
    const handle = entry.handle;
    if (handle) {
      handle.kill("SIGTERM");
      setTimeout(() => {
        if (entry.handle === handle) handle.kill("SIGKILL");
      }, 2_000).unref();
    }
    return { ok: true };
  }

  stopAll(): void {
    for (const connectionId of this.managed.keys()) {
      try {
        this.stop(connectionId);
      } catch {
        // Best-effort cleanup during shutdown.
      }
    }
  }
}
