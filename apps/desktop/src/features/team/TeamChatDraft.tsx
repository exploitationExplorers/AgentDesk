import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { TeamChatGraph } from "./team-chat-graph";
import type { useTeamDiscussion } from "./use-team-discussion";

export function TeamChatDraft({
  discussion,
  recipients,
}: {
  discussion: ReturnType<typeof useTeamDiscussion>;
  recipients: TeamChatGraph["recipients"];
}) {
  const { t } = useTranslation("team");
  const {
    draft,
    setDraft,
    submitDraft,
    mentionConnectionIds: selected,
    setMentionConnectionIds,
    broadcastAgents,
  } = discussion;
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const [cursor, setCursor] = useState(-1);
  const [highlight, setHighlight] = useState(0);
  const updateCursor = (element: HTMLTextAreaElement) => {
    const next = element.selectionStart === element.selectionEnd ? element.selectionStart : -1;
    if (next !== cursor) setHighlight(0);
    setCursor(next);
  };
  const match =
    cursor >= 0 && !broadcastAgents && selected.length < 30
      ? draft.slice(0, cursor).match(/(?:^|[\s\p{Script=Han}，。！？、])[@＠]([^\s@＠]*)$/u)
      : null;
  const query = match?.[1]?.toLowerCase();
  const options =
    query === undefined
      ? []
      : recipients.filter(
          (row) => !selected.includes(row.id) && row.label.toLowerCase().includes(query),
        );
  const index = highlight < options.length ? highlight : 0;
  const open = options.length > 0;
  function choose(id: string) {
    if (query === undefined || !options.some((o) => o.id === id)) return;
    const start = cursor - (match?.[1]?.length ?? 0) - 1;
    setMentionConnectionIds([...selected, id]);
    setDraft(draft.slice(0, start) + draft.slice(cursor));
    setCursor(-1);
    requestAnimationFrame(() => {
      input.current?.focus({ preventScroll: true });
      input.current?.setSelectionRange(start, start);
    });
  }

  // The composer scrolls independently on narrow screens. Keep the list outside its clip.
  useLayoutEffect(() => {
    if (!open) return;
    const position = () => {
      const box = input.current?.getBoundingClientRect();
      if (!box || !list.current) return;
      const width = Math.min(box.width, 360);
      Object.assign(list.current.style, {
        width: width + "px",
        left: box.left + "px",
        bottom: window.innerHeight - box.top + 4 + "px",
      });
    };
    position();
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    return () => {
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
    };
  }, [open]);
  useLayoutEffect(() => {
    if (open) list.current?.children[index]?.scrollIntoView({ block: "nearest" });
  }, [open, index, query]);

  return (
    <>
      <textarea
        id="team-draft"
        ref={input}
        className="max-xl:min-h-0! max-xl:px-2.5! max-xl:py-1.5! max-xl:text-xs! max-xl:leading-snug!"
        placeholder={t("page.messagePlaceholder")}
        value={draft}
        maxLength={12000}
        rows={2}
        aria-autocomplete="list"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? listId + "-" + index : undefined}
        onChange={(event) => {
          setDraft(event.currentTarget.value);
          setHighlight(0);
          updateCursor(event.currentTarget);
        }}
        onSelect={(event) => {
          if (cursor >= 0) updateCursor(event.currentTarget);
        }}
        onClick={(event) => updateCursor(event.currentTarget)}
        onBlur={() => setCursor(-1)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            submitDraft();
            return;
          }
          if (!open) return;
          if (event.key === "Escape") {
            event.preventDefault();
            setCursor(-1);
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            const option = options[index];
            if (option) choose(option.id);
          }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setHighlight(
              (index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length,
            );
          }
        }}
      />
      {open &&
        createPortal(
          <ul
            ref={list}
            id={listId}
            role="listbox"
            aria-label={t("page.mentionConnection")}
            className="fixed z-[100] max-h-32 overflow-y-auto overscroll-contain rounded-xl border border-border bg-surface p-1 text-fg shadow-lg"
          >
            {options.map((row, i) => (
              <li
                key={row.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === index}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(row.id)}
                className={`h-10 cursor-pointer truncate rounded-lg px-3 py-2 text-sm ${i === index ? "bg-brand text-white" : "hover:bg-surface-2"}`}
              >
                {row.label}
              </li>
            ))}
          </ul>,
          document.body,
        )}
    </>
  );
}
