import type { MeshJoinInput, MeshJoinResult, MeshPeer, MeshSessionInfo } from "@agentdesk/shared";
import { http } from "../../lib/http";

export const meshApi = {
  status: () => http.get<MeshSessionInfo>("/mesh/status"),
  refreshCode: () => http.post<MeshSessionInfo>("/mesh/refresh-code"),
  setPublicUrl: (publicUrl: string) =>
    http.post<MeshSessionInfo>("/mesh/public-url", { publicUrl }),
  join: (input: MeshJoinInput) => http.post<MeshJoinResult>("/mesh/join", input),
  invitePeer: (id: string) => http.post<MeshPeer>(`/mesh/peers/${encodeURIComponent(id)}/invite`),
  disconnectPeer: (id: string) =>
    http.delete<{ ok: boolean }>(`/mesh/peers/${encodeURIComponent(id)}`),
};
