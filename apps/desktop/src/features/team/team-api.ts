import { getSidecarInfo } from "../../lib/tauri";
import { TeamSession } from "@agentdesk/shared";
import { z } from "zod";

export const isTeamHost = () => import.meta.env.VITE_AGENTDESK_MODE === "team";
const TeamRequestError = z.object({ error: z.object({ message: z.string() }) });

export class TeamHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function teamApiUrl(path: string): Promise<string> {
  const base = isTeamHost() ? window.location.origin : (await getSidecarInfo()).url;
  return `${base}/team-api/v1${path}`;
}

export async function teamRequest<T>(
  path: string,
  token?: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(await teamApiUrl(path), {
    method: body === undefined ? "GET" : "POST",
    redirect: "error",
    signal,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const value: unknown = await response.json().catch(() => undefined);
    const result = TeamRequestError.safeParse(value);
    throw new TeamHttpError(
      response.status,
      result.success ? result.data.error.message : "团队请求未完成",
    );
  }
  const value: unknown = await response.json();
  return value as T;
}
const storageKey = "agentdesk.team.sessions";
export function readTeamSessions(): TeamSession[] {
  try {
    return TeamSession.array().parse(JSON.parse(localStorage.getItem(storageKey) ?? "[]"));
  } catch {
    return [];
  }
}
export function storeTeamSessions(sessions: TeamSession[]) {
  localStorage.setItem(storageKey, JSON.stringify(sessions));
}
