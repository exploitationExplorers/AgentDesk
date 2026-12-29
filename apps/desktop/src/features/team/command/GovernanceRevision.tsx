import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BookOpen, Search, Sparkles } from "lucide-react";
import type { TeamGovernanceBoard, TeamGovernanceInput } from "@agentdesk/shared";
import { RegressionEvidence } from "./RecallRegressions";
import { Button, Input, Select, Textarea } from "@agentdesk/ui";

type Task = TeamGovernanceBoard["tasks"][number];
type Proposal = TeamGovernanceBoard["proposals"][number];
type Controls = {
  busy: boolean;
  send: (input: TeamGovernanceInput) => Promise<TeamGovernanceBoard | undefined>;
};

function Sources({ items }: { items: Task["sources"] }) {
  const { t } = useTranslation("governance");
  return (
    <span className="text-xs">
      {items.map((pin) => t("version", pin)).join(" · ") || t("none")}
    </span>
  );
}

function Original({ text }: { text?: string }) {
  const { t } = useTranslation("governance");
  return (
    <section className="min-w-0 space-y-2 rounded-xl border border-border bg-brand/5 p-3">
      <h4 className="flex items-center gap-2 font-medium">
        <BookOpen aria-hidden size={15} />
        {t("original")}
      </h4>
      <p className="max-h-48 overflow-auto whitespace-pre-wrap leading-relaxed">
        {text || t("none")}
      </p>
    </section>
  );
}

export function GovernanceEditor({ task, send, busy }: Controls & { task: Task }) {
  const { t } = useTranslation("governance");
  const [query, search] = useState(task.regression?.query ?? "");
  const [target, choose] = useState(task.kind === "missed" ? "" : (task.sources[0]?.entryId ?? ""));
  const [preview, show] = useState<TeamGovernanceBoard["preview"]>();
  const [suggestions, suggest] = useState<Task["sources"]>([]);
  const [title, rename] = useState("");
  const [content, edit] = useState("");
  const [checked, confirm] = useState(false);
  const manual = task.kind === "expired" || task.kind === "conflict";
  const missed = task.kind === "missed";
  const candidates = missed ? suggestions : task.sources;
  const request = {
    id: task.id,
    query: query.trim(),
    target: target || undefined,
    expectedVersion: candidates.find((item) => item.entryId === target)?.version,
  };
  function reset() {
    show(undefined);
    confirm(false);
    rename("");
    edit("");
  }
  async function inspect(generate: boolean) {
    const result = await send({ action: "preview", ...request, generate });
    const check = result?.preview;
    if (!check) return;
    if (missed) suggest(check.before);
    show(check);
    confirm(false);
    rename(
      check.suggested?.title ?? candidates.find((item) => item.entryId === target)?.title ?? "",
    );
    edit(check.suggested?.content ?? "");
  }
  const allowed = query.trim().length >= 2 && !busy && (missed || !!target);
  return (
    <div className="grid min-w-0 gap-3">
      <h3 className="font-semibold">
        {t(`kind.${task.kind}`)} · <Sources items={task.sources} />
      </h3>
      <label className="grid gap-1.5">
        {t("query")}
        <Input
          readOnly={!!task.regression}
          placeholder={t("placeholder")}
          disabled={busy}
          maxLength={160}
          value={query}
          onChange={(event) => {
            search(event.target.value);
            reset();
            if (missed) {
              choose("");
              suggest([]);
            }
          }}
        />
      </label>
      {task.regression && task.sources[0] ? (
        <RegressionEvidence {...task.regression} source={task.sources[0]} />
      ) : (
        <p className="text-xs text-muted">{t("hint")}</p>
      )}
      <label className="grid gap-1.5">
        {t("target")}
        <Select
          value={target}
          disabled={busy || !!task.regression}
          onChange={(event) => {
            choose(event.target.value);
            reset();
          }}
        >
          {missed && <option value="">{t("new")}</option>}
          {candidates.map((item) => (
            <option key={item.entryId} value={item.entryId}>
              {t("version", item)}
            </option>
          ))}
        </Select>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!allowed} onClick={() => void inspect(false)}>
          <Search size={14} aria-hidden />
          {t("preview")}
        </Button>
        {!manual && (
          <Button size="sm" disabled={!allowed} onClick={() => void inspect(true)}>
            <Sparkles size={14} aria-hidden />
            {t("generate")}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted">{t(manual ? "manual" : "generateHint")}</p>
      {preview && (
        <>
          <div className="gov-result">
            {t("before")} · <Sources items={preview.before} />
          </div>
          <div className="gov-pair">
            <Original text={preview.original} />
            <section className="grid min-w-0 gap-2 rounded-xl border border-brand/20 p-3">
              <h4 className="font-semibold">{t("draft")}</h4>
              <Input
                disabled={busy}
                aria-label={t("titleField")}
                placeholder={t("titleField")}
                value={title}
                maxLength={160}
                onChange={(e) => {
                  rename(e.target.value);
                  confirm(false);
                }}
              />
              <Textarea
                disabled={busy}
                rows={5}
                aria-label={t("content")}
                placeholder={t("content")}
                value={content}
                maxLength={6000}
                onChange={(e) => {
                  edit(e.target.value);
                  confirm(false);
                }}
              />
            </section>
          </div>
          <label className="flex items-start gap-2 text-xs leading-5">
            <input
              className="mt-1"
              type="checkbox"
              checked={checked}
              disabled={busy}
              onChange={(e) => confirm(e.target.checked)}
            />
            {t(task.regression ? "regressions.share" : "confirm")}
          </label>
          <Button
            className="justify-self-end"
            disabled={!allowed || !checked || !title.trim() || !content.trim()}
            variant="primary"
            onClick={() => void send({ action: "submit", ...request, draft: { title, content } })}
          >
            {t("submit")}
          </Button>
        </>
      )}
    </div>
  );
}

export function GovernanceReview({
  item,
  owner,
  library,
  send,
  busy,
}: Controls & { item: Proposal; owner: boolean; library: () => void }) {
  const { t } = useTranslation("governance");
  const target = [...item.task.sources, ...item.before].find((pin) => pin.entryId === item.target);
  const decide = (action: "approve" | "reject" | "retest") =>
    void send({ action, proposalId: item.proposalId });
  return (
    <div className="grid min-w-0 gap-3">
      <h3 className="font-semibold">
        {t(`state.${item.state}`)} · {item.draft.title}
      </h3>
      <p>
        {t("query")} · {item.query}
      </p>
      {item.task.regression && target && (
        <RegressionEvidence {...item.task.regression} source={target} />
      )}
      {target ? (
        <p>
          {t("target")} · {t("version", target)}
        </p>
      ) : (
        <p>{t("new")}</p>
      )}
      <div className="gov-pair">
        <Original text={item.original ?? (target ? t("version", target) : t("new"))} />
        <section className="min-w-0 space-y-2 rounded-xl border border-brand/20 p-3">
          <h4 className="font-semibold">{t("draft")}</h4>
          <p className="max-h-48 overflow-auto whitespace-pre-wrap leading-relaxed">
            {item.draft.content}
          </p>
        </section>
      </div>
      <div className="gov-result">
        <p>
          {t("before")} · <Sources items={item.before} />
        </p>
        {item.after && (
          <p>
            {t("after")} · <Sources items={item.after} />
          </p>
        )}
      </div>
      {item.published && (
        <p>
          {t("published")} · {t("version", item.published)}
        </p>
      )}
      {item.state === "stale" && <p role="status">{t("stale")}</p>}
      {item.state === "pending" &&
        (owner ? (
          <div className="flex flex-wrap justify-end gap-2">
            <Button disabled={busy} onClick={() => decide("reject")}>
              {t("reject")}
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => decide("approve")}>
              {t("approve")}
            </Button>
          </div>
        ) : (
          <p role="status">{t("awaiting")}</p>
        ))}
      {item.state === "approved" && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong role="status" className={item.passed ? "text-success" : "text-warning"}>
            {t(
              item.passed === undefined
                ? "unchecked"
                : item.task.regression
                  ? item.passed
                    ? "regressions.passed"
                    : "regressions.failed"
                  : item.passed
                    ? "pass"
                    : "fail",
            )}
          </strong>
          {item.task.regression && (
            <Button disabled={busy} variant="primary" onClick={library}>
              {t("regressions.return")}
            </Button>
          )}
          <Button disabled={busy} onClick={() => decide("retest")}>
            {t("retest")}
          </Button>
        </div>
      )}
    </div>
  );
}
