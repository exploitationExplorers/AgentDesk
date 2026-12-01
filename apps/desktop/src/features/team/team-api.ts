import { getSidecarInfo } from "../../lib/tauri";
import { TeamSession } from "@agentdesk/shared";
import { z } from "zod";

export const isTeamHost = () => import.meta.env.VITE_AGENTDESK_MODE === "team";
const TeamRequestError = z.object({ error: z.object({ message: z.string() }) });

export async function teamRequest<T>(
  path: string,
  token?: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const base = isTeamHost() ? window.location.origin : (await getSidecarInfo()).url;
  const response = await fetch(`${base}/team-api/v1${path}`, {
    method: body === undefined ? "GET" : "POST",
    redirect: "error",
    signal,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const value: unknown = await response.json();
  if (!response.ok) {
    const result = TeamRequestError.safeParse(value);
    throw new Error(result.success ? result.data.error.message : "团队请求未完成");
  }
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
