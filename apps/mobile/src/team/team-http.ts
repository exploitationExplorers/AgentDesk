import type { ZodType } from "zod";

export interface TeamConnection {
  origin: string;
  token: string;
  roomId: string;
  memberId: string;
  roomName: string;
  deviceId?: string;
  portal?: true;
}

export type TeamIssue = "invalidAddress" | "invalidInvite" | "sessionExpired" | "unavailable";

export class TeamClientError extends Error {
  constructor(readonly issue: TeamIssue) {
    super(issue);
  }
}

export type TeamFetch = (
  url: string,
  options: {
    method: "GET" | "POST";
    redirect: "error";
    credentials: "omit";
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  headers?: Pick<Headers, "get">;
  body?: ReadableStream<Uint8Array> | null;
}>;

export function teamOrigin(address: string): string {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    throw new TeamClientError("invalidAddress");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.origin.length > 300
  ) {
    throw new TeamClientError("invalidAddress");
  }
  return url.origin;
}

export function createTeamRequest(fetchTeam: TeamFetch) {
  return async function request<T>(
    origin: string,
    path: string,
    schema: ZodType<T>,
    options: {
      token?: string;
      body?: unknown;
      signal?: AbortSignal;
      forbiddenMeansUnavailable?: boolean;
    },
  ): Promise<T> {
    const response = await fetchTeam(`${teamOrigin(origin)}/team-api/v1${path}`, {
      method: options.body === undefined ? "GET" : "POST",
      redirect: "error",
      credentials: "omit",
      headers: {
        Accept: "application/json",
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    });
    if (
      response.status === 401 ||
      (response.status === 403 && !options.forbiddenMeansUnavailable)
    ) {
      throw new TeamClientError(options.token ? "sessionExpired" : "invalidInvite");
    }
    if (!response.ok) throw new TeamClientError("unavailable");
    const result = schema.safeParse(await response.json());
    if (!result.success) throw new TeamClientError("unavailable");
    return result.data;
  };
}
