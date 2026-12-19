import { ApiError } from "../../lib/http";
import { getSidecarInfo } from "../../lib/tauri";
import { TeamSession } from "@agentdesk/shared";
import { z } from "zod";

export const isTeamHost = () => import.meta.env.VITE_AGENTDESK_MODE === "team";
const TeamRequestError = z.object({ error: z.object({ message: z.string() }) });

export class TeamHttpError extends Error {
  constructor(
    readonly status: number,
    readonly serverMessage?: string,
  ) {
    super(serverMessage ?? `Team request failed (${status}).`);
  }
}

export function teamErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof TeamHttpError) return error.serverMessage || fallback;
  if (error instanceof ApiError && error.code !== "HTTP_ERROR") return error.message;
  return fallback;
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
  extraHeaders?: Record<string, string>,
): Promise<T> {
  const response = await fetch(await teamApiUrl(path), {
    method: body === undefined ? "GET" : "POST",
    redirect: "error",
    signal,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...extraHeaders,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const value: unknown = await response.json().catch(() => undefined);
    const result = TeamRequestError.safeParse(value);
    throw new TeamHttpError(
      response.status,
      result.success ? result.data.error.message : undefined,
    );
  }
  const value: unknown = await response.json();
  return value as T;
}
const storageKey = "agentdesk.team.sessions";
export function projectSessions(identities: TeamSession[]) {
  const rooms = new Set<string>();
  return identities.filter(({ room }) => {
    if (rooms.has(room.id)) return false;
    rooms.add(room.id);
    return true;
  });
}
export function readTeamSessions() {
  return projectSessions(readTeamIdentities());
}
export function readTeamIdentities(): TeamSession[] {
  try {
    return TeamSession.array().parse(JSON.parse(localStorage.getItem(storageKey) ?? "[]"));
  } catch {
    return [];
  }
}
export function storeTeamSessions(sessions: TeamSession[]) {
  localStorage.setItem(storageKey, JSON.stringify(sessions));
}
