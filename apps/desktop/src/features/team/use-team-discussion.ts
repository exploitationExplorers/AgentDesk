import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { teamRequest } from "./team-api";

export function useTeamDiscussion(
  sessionToken: string | undefined,
  refreshRoom: () => Promise<unknown>,
) {
  // Keep the draft in the room page lifecycle while its discussion tab is hidden.
  const [draft, setDraft] = useState("");
  const [reply, setReply] = useState<string>();
  const [mentions, setMentions] = useState<string[]>([]);
  const bottom = useRef<HTMLDivElement>(null);
  const send = useMutation({
    mutationFn: ({ content, requestId }: { content: string; requestId: string }) =>
      teamRequest("/messages", sessionToken, {
        content,
        requestId,
        replyToId: reply,
        mentionIds: mentions,
      }),
    onSuccess: () => {
      setDraft("");
      setReply(undefined);
      setMentions([]);
      void refreshRoom().then(() => bottom.current?.scrollIntoView({ block: "end" }));
    },
  });

  const submitDraft = () => {
    const content = draft.trim();
    if (!content || send.isPending) return;
    send.mutate({ content, requestId: crypto.randomUUID() });
  };

  return {
    draft,
    setDraft,
    reply,
    setReply,
    mentions,
    setMentions,
    bottom,
    sending: send.isPending,
    error: send.error,
    submitDraft,
  };
}
