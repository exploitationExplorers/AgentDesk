import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { teamCanRunCode } from "@agentdesk/shared";
import type { TeamDetail, TeamMessage } from "@agentdesk/shared";
import { useSopReceipts } from "./automations/use-sop-receipts";
import { useRecallSource } from "./recall/ChatRecallSource";
import type { LocateLesson } from "./automations/SopMemoryLink";
import { TeamChatActivity } from "./TeamChatActivity";
import { groupTeamActivity } from "./team-chat-activity";
import { JumpToLatest } from "./TeamChatSections";
import { TeamChatConnectionNotice } from "./TeamChatConnectionNotice";
import { TeamChatComposer } from "./TeamChatComposer";
import { TeamChatLiveBar } from "./TeamChatLiveBar";
import { TeamChatMessageItem, type TeamMessageAction } from "./TeamChatMessageItem";
import { TeamChatPresenceBar } from "./TeamChatPresenceBar";
import { TeamChatWorkflowStrip } from "./TeamChatWorkflowStrip";
import { buildTeamChatGraph, resolveAuthorShortName } from "./team-chat-graph";
import type { useTeamDiscussion } from "./use-team-discussion";
import { useChatExperienceStatus } from "./use-team-experience-queue";

interface TeamDiscussionProps {
  connection: Parameters<typeof TeamChatConnectionNotice>[0]["state"];
  data: TeamDetail;
  token: string;
  onOpenSop: (runId: string) => void;
  onOpenLesson: LocateLesson;
  onOpenTask: (taskId: string) => void;
  onOpenMemory?: (taskId: string) => void;
  discussion: ReturnType<typeof useTeamDiscussion>;
  onMessageAction: (action: TeamMessageAction, messageId: string, operationId?: string) => void;
}

export function TeamDiscussion({
  connection,
  data,
  discussion,
  onMessageAction,
  token,
  onOpenTask,
  onOpenSop,
  onOpenLesson,
  onOpenMemory,
}: TeamDiscussionProps) {
  const { t } = useTranslation("team");
  const renderReceipt = useSopReceipts(data, token, onOpenSop, onOpenLesson);
  const recallSource = useRecallSource(data, token, onOpenLesson);
  const memoryByTask = useChatExperienceStatus(data, token, Boolean(onOpenMemory));
  const owner = data.me.role === "owner";
  const canRunDiffReview = teamCanRunCode(data.room, data.me);
  const myConnectionIds = useMemo(
    () => new Set((data.me.connections ?? []).map((connection) => connection.id)),
    [data.me.connections],
  );
  const systemLabel = t("page.systemActivity");
  const graph = useMemo(() => buildTeamChatGraph(data, systemLabel), [data, systemLabel]);
  const { bottom, mentionConnectionIds, setMentionConnectionIds } = discussion;
  const followLatest = useRef(true);
  const latest = data.messages.at(-1)?.seq ?? 0;
  const [seen, setSeen] = useState(latest);
  const unseen = latest > seen ? data.messages.filter((m) => m.seq > seen).length : 0;
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string>();
  const [searchQuery, setSearchQuery] = useState("");

  const visibleMessages = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return data.messages;
    return data.messages.filter((message) => {
      const authorName = resolveAuthorShortName(
        message,
        graph.membersById,
        graph.connectionsById,
        systemLabel,
      );
      return `${authorName} ${message.content} #${message.seq}`.toLowerCase().includes(query);
    });
  }, [data.messages, graph.connectionsById, graph.membersById, searchQuery, systemLabel]);

  const rows = useMemo(
    () => (searchQuery.trim() ? visibleMessages : groupTeamActivity(visibleMessages)),
    [searchQuery, visibleMessages],
  );

  const handleQuickMention = useCallback(
    (connectionId: string) => {
      if (mentionConnectionIds.includes(connectionId)) {
        setMentionConnectionIds(mentionConnectionIds.filter((value) => value !== connectionId));
      } else if (mentionConnectionIds.length < 30) {
        setMentionConnectionIds([...mentionConnectionIds, connectionId]);
      }
      document.getElementById("team-draft")?.focus();
    },
    [mentionConnectionIds, setMentionConnectionIds],
  );

  const canManageMessage = useCallback(
    (messageId: string) => {
      const target = graph.messagesById.get(messageId);
      if (!target) return false;
      if (target.ruleRootId)
        return owner || graph.messagesById.get(target.ruleRootId)?.authorId === data.me.id;
      if (target.workflowId)
        return owner || graph.messagesById.get(target.workflowId)?.authorId === data.me.id;
      const targetTrail = graph.trailByMessageId.get(messageId);
      return (
        (target.authorId === data.me.id && target.authorKind === "human") ||
        owner ||
        (targetTrail?.parent?.authorKind === "human" &&
          targetTrail.parent.authorId === data.me.id &&
          !!targetTrail.parent.reviewConnectionId &&
          targetTrail.parent.mentionConnectionIds?.[0] === target.authorConnectionId)
      );
    },
    [data.me.id, graph.messagesById, graph.trailByMessageId, owner],
  );

  useLayoutEffect(() => {
    const stream = bottom.current?.parentElement;
    if (!stream) return;
    let width = stream.clientWidth;
    let height = stream.clientHeight;
    const sync = () => {
      // Chromium can emit a scroll anchoring event before its resize notification.
      if (width !== stream.clientWidth || height !== stream.clientHeight) return;
      followLatest.current = stream.scrollHeight - stream.clientHeight - stream.scrollTop < 48;
      if (followLatest.current && !searchQuery) setSeen(latest);
    };
    stream.addEventListener("scroll", sync, { passive: true });
    // The composer and live dispatch bar can resize independently of the message count.
    const observer = new ResizeObserver(() => {
      width = stream.clientWidth;
      height = stream.clientHeight;
      if (followLatest.current) stream.scrollTop = stream.scrollHeight;
    });
    observer.observe(stream);
    return () => {
      observer.disconnect();
      stream.removeEventListener("scroll", sync);
    };
  }, [bottom, latest, searchQuery]);

  useLayoutEffect(() => {
    const stream = bottom.current?.parentElement;
    if (stream && followLatest.current && !searchQuery) {
      stream.scrollTop = stream.scrollHeight;
      setSeen(latest);
    }
  }, [bottom, latest, searchQuery]);
  const jumpToLatest = () => {
    followLatest.current = true;
    setSearchQuery("");
    setSeen(latest);
    const stream = bottom.current?.parentElement;
    if (stream) stream.scrollTop = stream.scrollHeight;
  };

  useEffect(() => {
    return () => {
      if (highlightTimer.current) globalThis.clearTimeout(highlightTimer.current);
    };
  }, []);

  const jumpToMessage = useCallback((messageId: string) => {
    const id = `team-message-${messageId}`;
    // A correction and its original may not match the same search.
    if (!document.getElementById(id)) flushSync(() => setSearchQuery(""));
    const target = document.getElementById(id);
    if (!target) return;
    target.scrollIntoView({ block: "center" });
    target.focus?.({ preventScroll: true });
    setHighlightedMessageId(messageId);
    if (highlightTimer.current) globalThis.clearTimeout(highlightTimer.current);
    highlightTimer.current = globalThis.setTimeout(() => {
      setHighlightedMessageId((current) => (current === messageId ? undefined : current));
    }, 1800);
  }, []);

  const renderMessage = (message: TeamMessage) => (
    <TeamChatMessageItem
      key={message.id}
      data={data}
      message={message}
      graph={graph}
      systemLabel={systemLabel}
      owner={owner}
      canRunDiffReview={canRunDiffReview}
      myConnectionIds={myConnectionIds}
      canManage={canManageMessage(message.id)}
      isHighlighted={highlightedMessageId === message.id}
      memoryByTask={memoryByTask}
      recall={recallSource(message, graph.trailByMessageId.get(message.id)?.parent)}
      discussion={discussion}
      onOpenTask={onOpenTask}
      onOpenMemory={onOpenMemory}
      onJumpToMessage={jumpToMessage}
      onMessageAction={onMessageAction}
    />
  );

  return (
    <>
      <TeamChatConnectionNotice state={connection} />
      <TeamChatWorkflowStrip
        steps={graph.workflowSteps}
        activeCount={graph.activeDeliveries.length}
        handoffCount={graph.handoffCount}
        onJumpToMessage={jumpToMessage}
      />

      <TeamChatPresenceBar
        connections={graph.activeConnections}
        activeDeliveries={graph.activeDeliveries}
        selectedConnectionIds={mentionConnectionIds}
        query={searchQuery}
        matchCount={visibleMessages.length}
        totalCount={data.messages.length}
        onQueryChange={setSearchQuery}
        onQuickMention={handleQuickMention}
      />

      <div
        className="team-messages max-xl:p-3! max-xl:gap-2!"
        aria-label={t("page.projectMessages")}
      >
        {!data.messages.length ? (
          <p className="team-muted">{t("page.emptyMessages")}</p>
        ) : !visibleMessages.length ? (
          <p className="team-muted">{t("chat.presence.noMatches")}</p>
        ) : null}

        {rows.map((row) =>
          Array.isArray(row) ? (
            <TeamChatActivity key={row[0]!.id} count={row.length} latest={row.at(-1)!.content}>
              {row.map(renderMessage)}
            </TeamChatActivity>
          ) : row.sopReceipt && row.authorKind === "system" && !searchQuery.trim() ? (
            renderReceipt(row)
          ) : (
            renderMessage(row)
          ),
        )}

        <div ref={bottom} />
      </div>

      <JumpToLatest count={unseen} jump={jumpToLatest} />
      <TeamChatLiveBar
        entries={graph.activeDeliveries}
        onJumpToMessage={jumpToMessage}
        onCancel={discussion.cancel}
        canCancel={(entry) => {
          const message = graph.messagesById.get(entry.messageId);
          return !message?.rule && !message?.ruleRootId && canManageMessage(entry.messageId);
        }}
        cancelling={discussion.cancelling}
      />

      <TeamChatComposer data={data} graph={graph} discussion={discussion} />
    </>
  );
}
