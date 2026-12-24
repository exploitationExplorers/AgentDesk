import {
  AppError,
  ErrorCode,
  TeamLocalAgentFailure,
  TeamLocalConnectInput,
  TeamLocalDisconnectInput,
  TeamLocalRestartInput,
  type TeamLocalAgentErrorCode,
  type TeamLocalChatPreset,
  type TeamLocalManagedAgent,
} from "@agentdesk/shared";
import {
  createDefaultLocalAgentLauncher,
  detectLocalAgentProviders,
  presetSetupError,
  validateTeamServerOrigin,
  type LocalAgentLauncher,
} from "./team-local-agent-launcher";
import { LocalAgentProcess } from "./team-local-agent-process";
import {
  localFailure,
  pairLocalAgent,
  revokeLocalAgent,
  verifyDisconnect,
} from "./team-local-agent-session";
import { LocalAgentStorage, type LocalAgentHome } from "./team-local-agent-storage";

export type { LocalAgentLauncher, ManagedChildHandle } from "./team-local-agent-launcher";

interface ManagedEntry extends LocalAgentHome {
  child?: LocalAgentProcess;
  busy?: boolean;
  saved?: boolean;
}

function markError(entry: ManagedEntry, code: TeamLocalAgentErrorCode) {
  entry.info.status = "error";
  entry.info.errorCode = code;
}

function failureCode(error: unknown): TeamLocalAgentErrorCode {
  if (error instanceof AppError && error.message === "TEAM_CLI_NOT_FOUND") return "cli_missing";
  const result = TeamLocalAgentFailure.safeParse(
    error instanceof AppError ? error.details : undefined,
  );
  return result.success ? result.data.errorCode : "isolation_failed";
}

// This owner is created only by the desktop sidecar. Human credentials live in
// the request stack, never in managed entries, process callbacks or metadata.
export class TeamLocalAgentManager {
  private readonly managed = new Map<string, ManagedEntry>();
  private readonly storage: LocalAgentStorage;
  private readonly launcher: LocalAgentLauncher;

  constructor(
    dataDir: string,
    private readonly shutdown: AbortSignal,
    private readonly customLauncher?: LocalAgentLauncher,
    private readonly timeoutMs = 125_000,
  ) {
    this.storage = new LocalAgentStorage(dataDir);
    for (const entry of this.storage.recover())
      this.managed.set(entry.info.connectionId, { ...entry, saved: true });
    this.launcher = customLauncher ?? createDefaultLocalAgentLauncher();
    shutdown.addEventListener("abort", () => this.stopAll(), { once: true });
  }

  detectProviders() {
    return detectLocalAgentProviders();
  }

  list(roomId?: string): TeamLocalManagedAgent[] {
    return [...this.managed.values()]
      .filter(({ info }) => !roomId || info.roomId === roomId)
      .map(({ info }) => structuredClone(info));
  }

  private find(id: string) {
    const entry = this.managed.get(id);
    if (!entry) throw new AppError(ErrorCode.NotFound, "TEAM_LOCAL_AGENT_NOT_FOUND");
    return entry;
  }

  private checkProvider(preset: TeamLocalChatPreset) {
    if (this.shutdown.aborted) throw localFailure("start_cancelled");
    const failure = !this.customLauncher && presetSetupError(preset);
    if (failure) throw localFailure(failure);
  }

  async connect(raw: unknown, signal?: AbortSignal) {
    const input = TeamLocalConnectInput.parse(raw);
    const server = validateTeamServerOrigin(input.serverUrl);
    this.checkProvider(input.preset);
    const active = signal ? AbortSignal.any([this.shutdown, signal]) : this.shutdown;
    const session = await pairLocalAgent(server, input, active);
    const { connectionId } = session;
    if (this.managed.has(connectionId)) throw localFailure("pair_failed");
    const entry: ManagedEntry = {
      server,
      busy: true,
      info: {
        connectionId,
        roomId: session.room.id,
        memberId: session.member.id,
        preset: input.preset,
        timeouts: input.timeouts,
        name: input.name,
        status: "starting",
        startedAt: new Date().toISOString(),
      },
    };
    this.managed.set(connectionId, entry);
    try {
      this.storage.create(entry, session.token);
      entry.saved = true;
      return await this.launch(entry, input.preset, active);
    } catch (error) {
      const code = failureCode(error);
      const rollback = await this.rollback(entry, input.sessionToken);
      throw localFailure(code, { connectionId, rollback });
    } finally {
      entry.busy = false;
    }
  }

  private async rollback(
    entry: ManagedEntry,
    token: string,
  ): Promise<TeamLocalAgentFailure["rollback"]> {
    const id = entry.info.connectionId;
    entry.info.disconnectRequired = true;
    if (entry.saved && entry.info.preset) {
      try {
        this.storage.update(entry, entry.info.preset, true);
      } catch {
        /* Still revoke if the directory became unsafe. */
      }
    }
    let revoked = false;
    try {
      await revokeLocalAgent(entry.server, id, token);
      revoked = true;
      if (entry.child) await entry.child.stop();
      if (entry.saved) this.storage.remove(entry);
      this.managed.delete(id);
      return "revoked";
    } catch {
      markError(entry, revoked ? "cleanup_failed" : "revoke_failed");
      return revoked ? "cleanup_required" : "disconnect_required";
    }
  }

  async restart(id: string, raw: unknown = {}, signal?: AbortSignal) {
    const input = TeamLocalRestartInput.parse(raw);
    const entry = this.find(id);
    if (entry.busy || entry.child) throw localFailure("busy", {}, ErrorCode.Conflict);
    if (entry.info.disconnectRequired) throw localFailure("revoke_failed", {}, ErrorCode.Conflict);
    const preset = entry.info.preset ?? input.preset;
    if (!preset || (input.preset && input.preset !== preset))
      throw localFailure("preset_required", {}, ErrorCode.BadRequest);
    this.checkProvider(preset);
    entry.busy = true;
    try {
      return await this.launch(
        entry,
        preset,
        signal ? AbortSignal.any([signal, this.shutdown]) : this.shutdown,
        input.timeouts,
      );
    } finally {
      entry.busy = false;
    }
  }

  private async launch(
    entry: ManagedEntry,
    preset: TeamLocalChatPreset,
    signal: AbortSignal,
    timeouts = entry.info.timeouts,
  ) {
    const info = entry.info;
    try {
      if (signal.aborted) throw localFailure("start_cancelled");
      const dataDir = this.storage.check(entry);
      info.status = "starting";
      info.startedAt = new Date().toISOString();
      delete info.errorCode;
      const handle = this.launcher({ preset, dataDir });
      const child = new LocalAgentProcess(handle, info.connectionId, (error) => {
        if (entry.child !== child) return;
        entry.child = undefined;
        if (error) markError(entry, error);
        else info.status = "stopped";
      });
      entry.child = child;
      const failure = await child.wait(signal, this.timeoutMs);
      if (failure) throw localFailure(failure);
      this.storage.update({ ...entry, info: { ...info, timeouts } }, preset);
      info.preset = preset;
      try {
        const sent = handle.send({
          type: "start",
          connectionId: info.connectionId,
          ...(timeouts && { timeouts }),
        });
        if (!sent) throw localFailure("listener_exited");
      } catch (error) {
        // A rejected start must not silently extend the next restart's deadlines.
        if (timeouts !== info.timeouts) this.storage.update(entry, preset);
        throw error;
      }
      info.timeouts = timeouts;
      info.status = "listening";
      return structuredClone(info);
    } catch (error) {
      const code = failureCode(error);
      await entry.child?.stop();
      markError(entry, code);
      throw localFailure(code, { connectionId: info.connectionId });
    }
  }

  async stop(id: string) {
    const entry = this.find(id);
    await entry.child?.stop();
    entry.info.status = "stopped";
    return { ok: true } as const;
  }

  async disconnect(id: string, raw: unknown) {
    const input = TeamLocalDisconnectInput.parse(raw);
    const entry = this.find(id);
    if (entry.busy) throw localFailure("busy", {}, ErrorCode.Conflict);
    entry.busy = true;
    try {
      const active = await verifyDisconnect(entry, input);
      await this.stop(id);
      entry.info.disconnectRequired = true;
      try {
        if (entry.saved && entry.info.preset) this.storage.update(entry, entry.info.preset, true);
      } catch {
        // An unsafe local path must not prevent remote revocation.
      }
      if (active) {
        try {
          await revokeLocalAgent(entry.server, id, input.sessionToken);
        } catch {
          markError(entry, "revoke_failed");
          throw localFailure("revoke_failed", { connectionId: id });
        }
      }
      try {
        if (entry.saved) this.storage.remove(entry);
      } catch {
        markError(entry, "cleanup_failed");
        throw localFailure("cleanup_failed", { connectionId: id });
      }
      this.managed.delete(id);
      return { ok: true } as const;
    } finally {
      entry.busy = false;
    }
  }

  stopAll() {
    for (const id of this.managed.keys()) void this.stop(id).catch(() => undefined);
  }
}
