import type { TeamLocalAgentErrorCode, TeamLocalListenerEvent } from "@agentdesk/shared";
import { TeamRequestError } from "./client.js";

export class ChatProbeError extends Error {
  constructor(
    readonly code: TeamLocalAgentErrorCode,
    message: string,
  ) {
    super(message);
  }
}

// Only classify failed processes. Never return CLI output, paths or provider diagnostics.
export function providerFailure(text: string): TeamLocalAgentErrorCode {
  if (/quota|usage.limit|rate.limit|credit.{0,15}(exhausted|insufficient)|\b429\b/i.test(text))
    return "quota_exceeded";
  if (
    /not (signed|logged) in|login required|sign in required|unauthorized|invalid.api.key|\b401\b/i.test(
      text,
    )
  )
    return "auth_required";
  if (/timed? ?out|timeout|deadline exceeded/i.test(text)) return "probe_timeout";
  if (
    /network|connection (refused|reset)|dns error|failed to connect|error sending request/i.test(
      text,
    )
  )
    return "network_error";
  return "probe_failed";
}

export function listenerFailure(error: unknown): TeamLocalAgentErrorCode {
  if (error instanceof ChatProbeError) return error.code;
  // A newer listener or an expired lease ends this process without revoking the pairing.
  if (error instanceof TeamRequestError && error.status === 409) return "listener_exited";
  if (error instanceof TeamRequestError && [401, 403].includes(error.status)) return "revoked";
  if (error instanceof Error && error.name === "TimeoutError") return "probe_timeout";
  if (error instanceof TypeError && error.message === "fetch failed") return "network_error";
  return "probe_failed";
}

export function reportListener(event: TeamLocalListenerEvent) {
  if (process.connected) process.send?.(event, () => undefined);
}
