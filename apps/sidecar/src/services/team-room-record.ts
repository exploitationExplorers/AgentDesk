import type {
  TeamChatReviewReason,
  TeamImportHistoryEntry,
  TeamImportReport,
  TeamRoom,
  TeamChatReaskReviewReceipt,
  TeamMember,
  TeamMessage,
} from "@agentdesk/shared";
import type { LeasedTask } from "./team-task-lease";
export type RepairRound = {
  draftQuestion: string;
  reviewQuestion?: string;
  reviewerId: string;
  reviewerName: string;
  reviewerRevision: number;
  returned?: TeamChatReviewReason;
  decidedAt?: string;
  acceptedAt?: string;
  submittedAt?: string;
  proposalDigest?: string;
  proposalSequence?: number;
  priorProposals?: number[];
};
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
  repairs?: Record<string, RepairRound[]>;
  chatRecipients?: Record<string, string[]>;
  chatKnowledge?: Record<
    string,
    {
      entryId: string;
      version: number;
      reviewCount: number;
      offset?: number;
      repair?: { source: string; round: number; stage: "draft" | "review" };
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
