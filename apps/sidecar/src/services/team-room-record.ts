import type {
  TeamImportHistoryEntry,
  TeamImportReport,
  TeamRoom,
  TeamChatReaskReviewReceipt,
  TeamMember,
  TeamMessage,
} from "@agentdesk/shared";
import type { LeasedTask } from "./team-task-lease";
export type RoomRecord = {
  id: string;
  room: TeamRoom;
  goalRevision?: string;
  latestImport?: TeamImportReport & { digest: string; binding: string };
  importHistory?: TeamImportHistoryEntry[];
  members: TeamMember[];
  messages: TeamMessage[];
  tasks: LeasedTask[];
  receipts: Record<string, { fingerprint: string; messageId: string }>;
  recall?: Record<
    string,
    {
      memberId: string;
      revision: number;
      enabled: boolean;
      run?: {
        taskId: string;
        attempt: number;
        pins: { entryId: string; version: number; reviewCount: number }[];
      };
    }
  >;
  chatRecipients?: Record<string, string[]>;
  chatKnowledge?: Record<
    string,
    {
      entryId: string;
      version: number;
      reviewCount: number;
      dispatch?: true;
      recallRevision?: number;
      providedAt?: string;
      reaskOf?: string;
      review?: TeamChatReaskReviewReceipt;
    }[]
  >;
  chatListeners?: Record<
    string,
    {
      id: string;
      expires: number;
      claim?: { after: number; seq: number; messageId: string };
      resumed?: { listenerId: string; requestId: string; after: number };
    }
  >;
  chatDispatches?: Record<string, string[]>;
  planReceipts?: Record<string, { fingerprint: string; taskIds: string[] }>;
};
export type TeamActor = {
  roomId: string;
  memberId: string;
  kind: "human" | "agent";
  credentialId?: string;
  connectionId?: string;
  deviceId?: string;
};
