import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowUp, Network, X } from "lucide-react";
import { Dialog } from "@agentdesk/ui";
import {
  TeamChatModes,
  TeamChatRule,
  TeamChatRuleLimit,
  TeamChatRuleMinutes,
  TeamChatWorkflowContentLimit,
  teamChatListening,
  teamChatReplyBudget,
  type TeamMessage,
  type TeamChatMode,
} from "@agentdesk/shared";
import type { TeamChatGraph } from "./team-chat-graph";
import type { useTeamDiscussion } from "./use-team-discussion";

interface Props {
  discussion: ReturnType<typeof useTeamDiscussion>;
  graph: TeamChatGraph;
  messages: TeamMessage[];
}

export function TeamChatRules(props: Props) {
  const { t } = useTranslation("team");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        disabled={props.discussion.sending}
        className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-brand/10 px-2 py-1 text-xs text-brand hover:bg-brand/20"
        onClick={() => setOpen(true)}
      >
        <Network size={14} aria-hidden="true" />
        {t("rules.title")}
      </button>
      {open && <RuleEditor {...props} close={() => setOpen(false)} />}
    </>
  );
}

function RuleEditor({ discussion, graph, messages, close }: Props & { close: () => void }) {
  const { t } = useTranslation("team");
  const { draft, setDraft, sending, sendRule, writable } = discussion;
  const previous = messages.findLast((m) => m.rule)?.rule;
  const [selected, setMode] = useState<TeamChatMode>("mentions");
  const [ids, setIds] = useState<string[]>([]);
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [peer, setPeer] = useState(false);
  const [serial, setSerial] = useState(false);
  const [history, setHistory] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const available = graph.recipients;
  const all = selected === "all";
  const requiresDuty = selected === "roles" || selected === "custom";
  const missing =
    ids.some((id) => !available.some((row) => row.id === id)) ||
    (all && available.length !== ids.length);
  const limit = selected === "review" ? 2 : TeamChatRuleLimit;
  function setSelected(mode: TeamChatMode) {
    setMode(mode);
    setPeer(false);
    setSerial(false);
    setIds(mode === "all" ? available.map((r) => r.id) : all ? [] : ids);
  }
  function reuse(rule: TeamChatRule) {
    setMode(rule.mode);
    setPeer(!!rule.peerReview);
    setSerial(!!rule.sequential);
    setHistory(rule.history);
    setIds(rule.participants.map((p) => p.connectionId));
    setRoles(Object.fromEntries(rule.participants.map((p) => [p.connectionId, p.duty ?? ""])));
  }
  function moveUp(index: number) {
    const reordered = [...ids];
    const [id] = reordered.splice(index, 1);
    if (id) reordered.splice(index - 1, 0, id);
    setIds(reordered);
  }
  const checked = TeamChatRule.safeParse({
    mode: selected,
    history,
    participants: ids.map((connectionId) => ({
      connectionId,
      ...(requiresDuty && { duty: roles[connectionId] }),
    })),
    ...(peer && { peerReview: true }),
    ...(serial && { sequential: true }),
  });
  const tooLong = draft.trim().length > TeamChatWorkflowContentLimit;
  const label = (mode: TeamChatMode) => t(`rules.${mode}`);
  const hint = (mode: TeamChatMode) => t(`rules.${mode}Hint`);
  const ready = checked.success && !missing && draft.trim() && !tooLong && writable && !sending;
  return (
    <Dialog
      open
      title={t("rules.title")}
      closeLabel={t("page.close")}
      onOpenChange={(value) => {
        if (!value && !sending) close();
      }}
      className="max-h-[92dvh] w-[min(740px,95vw)] bg-surface text-fg"
      footer={
        <div className="flex w-full items-center justify-between gap-2 text-xs">
          <span role="status" className="text-muted">
            {submitted && discussion.error
              ? t("rules.error")
              : missing
                ? t("rules.stale")
                : tooLong
                  ? t("rules.maxLength", { limit: TeamChatWorkflowContentLimit })
                  : checked.success
                    ? t("rules.limit", {
                        count: teamChatReplyBudget(checked.data),
                        minutes: TeamChatRuleMinutes,
                      })
                    : t("rules.invalid")}
          </span>
          <button
            type="button"
            className="shrink-0 rounded-xl bg-brand px-4 py-2.5 font-medium text-white disabled:opacity-40"
            disabled={!ready}
            onClick={() => {
              if (ready && checked.success) {
                setSubmitted(true);
                sendRule(checked.data, close);
              }
            }}
          >
            {sending ? t("connect.sending") : t("rules.send")}
          </button>
        </div>
      }
    >
      <fieldset
        disabled={sending}
        className="min-w-0 space-y-3 text-sm"
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault();
        }}
      >
        <label className="block text-xs font-medium">
          {t("rules.prompt")}
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.currentTarget.value)}
            maxLength={12000}
            rows={2}
            className="mt-1 block w-full resize-y rounded-xl border bg-surface-2 px-3 py-2 text-sm"
          />
        </label>
        <div className="grid grid-cols-1 min-[360px]:grid-cols-2 sm:grid-cols-3 gap-2">
          {TeamChatModes.map((m) => (
            <button
              key={m}
              type="button"
              aria-label={label(m)}
              aria-pressed={selected === m}
              onClick={() => setSelected(m)}
              className={`min-w-0 rounded-xl border p-2 text-left ${selected === m ? "border-brand bg-brand/10 text-brand" : "border-muted/30 bg-surface hover:border-brand/60"}`}
            >
              <span className="block text-sm font-medium">{label(m)}</span>
              <span className="hidden sm:line-clamp-2 text-xs text-muted">{hint(m)}</span>
            </button>
          ))}
        </div>
        <p className="text-xs text-muted">{hint(selected)}</p>
        {selected === "independent" && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={peer} onChange={(e) => setPeer(e.target.checked)} />
            {t("rules.peer")}
          </label>
        )}
        {selected === "custom" && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={serial} onChange={(e) => setSerial(e.target.checked)} />
            {t("rules.sequential")}
          </label>
        )}
        <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
          <strong>{t("rules.order", { limit })}</strong>
          {previous && (
            <button
              type="button"
              className="text-brand hover:underline"
              onClick={() => reuse(previous)}
            >
              {t("rules.reuse")}
            </button>
          )}
        </div>
        {missing && (
          <button
            type="button"
            className="text-brand underline"
            onClick={() => setIds(all ? available.map((r) => r.id) : [])}
          >
            {t("rules.reset")}
          </button>
        )}
        {!all && (
          <div className="flex flex-wrap gap-2">
            {available.map((row) => {
              const id = row.id;
              const picked = ids.includes(id);
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={picked}
                  disabled={!picked && ids.length >= limit}
                  onClick={() =>
                    setIds(picked ? ids.filter((value) => value !== id) : [...ids, id])
                  }
                  className="max-w-full truncate rounded-full border px-3 py-1.5 text-xs aria-pressed:border-brand aria-pressed:text-brand disabled:opacity-40"
                >
                  {row.label}
                </button>
              );
            })}
          </div>
        )}
        <ol className="space-y-1" aria-label={t("rules.selected")}>
          {ids.map((id, index) => {
            const row = available.find((r) => r.id === id);
            const name = row?.label ?? t("rules.missing");
            const entry = graph.connectionsById.get(id);
            const live = entry && teamChatListening(entry.connection);
            return (
              <li
                key={id}
                className="flex flex-wrap sm:flex-nowrap items-center gap-2 rounded-xl border border-muted/30 bg-surface p-2 text-xs"
              >
                <b className="text-brand">#{index + 1}</b>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{name}</p>
                  {row && (
                    <span className={live ? "text-brand" : "text-muted"}>
                      {t(live ? "rules.live" : "rules.unlisted")}
                    </span>
                  )}
                </div>
                {!all && index > 0 && (
                  <button
                    type="button"
                    aria-label={t("rules.up", { name })}
                    className="p-1.5"
                    onClick={() => moveUp(index)}
                  >
                    <ArrowUp size={14} />
                  </button>
                )}
                {!all && (
                  <button
                    type="button"
                    aria-label={t("rules.remove", { name })}
                    className="p-1.5"
                    onClick={() => setIds(ids.filter((v) => v !== id))}
                  >
                    <X size={14} />
                  </button>
                )}
                {requiresDuty && (
                  <input
                    maxLength={240}
                    aria-label={t("rules.role") + " " + name}
                    value={roles[id] ?? ""}
                    onChange={(e) => setRoles({ ...roles, [id]: e.currentTarget.value })}
                    placeholder={t("rules.role")}
                    className="w-full sm:w-56 rounded-lg border border-muted/30 bg-surface px-2 py-2"
                  />
                )}
              </li>
            );
          })}
        </ol>
        <label className="flex flex-wrap items-center gap-2 text-xs">
          {t("rules.history")}
          <select
            value={history}
            onChange={(e) => setHistory(Number(e.target.value))}
            className="rounded-lg border bg-surface px-2 py-1"
          >
            {[0, 1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs text-muted">{t("rules.scope")}</p>
      </fieldset>
    </Dialog>
  );
}
