import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Play, Plus, RefreshCw } from "lucide-react";
import { TeamRecallRegressionInput, TeamRecallRegressionBoard } from "@agentdesk/shared";
import { Button } from "@agentdesk/ui";
import { TeamHttpError, teamRequest } from "../team-api";
import { GovernanceSurface } from "./GovernanceSurface";
import { recallTrend } from "./recall-trend";
import { RecallCaseForm } from "./RecallCaseForm";
import { RecallEvidence, RecallQuality } from "./RecallQuality";

type Case = TeamRecallRegressionBoard["cases"][number];
type Props = {
  token: string;
  scope: TeamRecallRegressionInput["environment"];
  repair: (id: string) => void;
};

export function RegressionEvidence({
  source,
  expectation,
  hits,
}: Pick<Case, "source" | "expectation"> & { hits: Case["source"][] }) {
  const { t } = useTranslation("governance");
  return (
    <RecallEvidence
      expected={t(`regressions.${expectation}`) + " · " + t("version", source)}
      actual={hits.map((hit) => t("version", hit))}
      labels={{
        expected: t("regressions.expected"),
        actual: t("regressions.actual"),
        empty: t("none"),
      }}
    />
  );
}

function Quality({ board }: { board: TeamRecallRegressionBoard }) {
  const { t } = useTranslation("governance", { keyPrefix: "regressions" });
  const failed = board.cases.filter((c) => c.state === "failed");
  const passed = board.cases.filter((c) => c.state === "passed").length;
  const stale = board.cases.filter((c) => c.state === "stale").length;
  const missed = failed.filter((c) => c.expectation === "include").length;
  const history = recallTrend(board.history, board.cases.length);
  return (
    <RecallQuality
      passed={passed}
      total={passed + failed.length}
      missed={missed}
      wrong={failed.length - missed}
      stale={stale}
      history={history}
      labels={{
        rate: t("rate"),
        missed: t("missed"),
        wrong: t("wrong"),
        stale: t("stale"),
        trend: t("trend"),
        emptyTrend: t("emptyTrend"),
        coverage: t("coverage", { valid: passed + failed.length, visible: board.cases.length }),
        historyHint: t("historyHint", { complete: history.length, recent: board.history.length }),
      }}
    />
  );
}

export function RecallRegressions({ token, scope, repair }: Props) {
  const { t } = useTranslation("governance");
  const [board, show] = useState<TeamRecallRegressionBoard>();
  const [selected, select] = useState<string>();
  const [error, fail] = useState<"denied" | "changed" | "failed" | "regressions.invalid">();
  const [busy, wait] = useState<TeamRecallRegressionInput["action"]>();
  const controller = useRef<AbortController | null>(null);
  const send = useCallback(
    async (input: TeamRecallRegressionInput) => {
      if (controller.current) return;
      const operation = new AbortController();
      controller.current = operation;
      wait(input.action);
      fail(undefined);
      try {
        const body = TeamRecallRegressionInput.parse({ ...input, environment: scope });
        const result = TeamRecallRegressionBoard.parse(
          await teamRequest<unknown>("/memory/regressions", token, body, operation.signal),
        );
        if (operation.signal.aborted) return;
        show(result);
        if (input.action === "save") {
          select(
            result.cases.find(
              (item) =>
                item.query === input.query &&
                item.source.entryId === input.entryId &&
                item.expectation === input.expectation,
            )?.id,
          );
        } else if (input.action === "run" && !input.caseIds) {
          select(result.cases.find((item) => item.state === "failed")?.id);
        }
        return result;
      } catch (cause) {
        if (operation.signal.aborted) return;
        const status = cause instanceof TeamHttpError ? cause.status : 0;
        if (status === 400 && input.action === "save") fail("regressions.invalid");
        else {
          show(undefined);
          select(undefined);
          fail(status === 401 || status === 403 ? "denied" : status === 409 ? "changed" : "failed");
        }
      } finally {
        if (controller.current === operation) {
          controller.current = null;
          wait(undefined);
        }
      }
    },
    [token, scope],
  );
  useEffect(() => {
    void send({ action: "list" });
    return () => {
      controller.current?.abort();
      controller.current = null;
    };
  }, [send]);
  const cases = board?.cases ?? [];
  const chosen = cases.find((c) => c.id === selected) ?? cases[0];
  const creating = selected === "new";
  const full = cases.length >= 24;
  const run = (id?: string) =>
    void send({ action: "run", runId: crypto.randomUUID(), ...(id && { caseIds: [id] }) });
  return (
    <div className="grid min-w-0 gap-2 sm:gap-3">
      {board && <Quality board={board} />}
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto w-full text-xs text-muted sm:w-auto">{t("regressions.private")}</p>
        <Button
          size="sm"
          disabled={!!busy || creating}
          onClick={() => void send({ action: "list" })}
        >
          <RefreshCw aria-hidden size={14} />
          {t("reload")}
        </Button>
        <Button
          size="sm"
          disabled={!!busy || creating || full || !board?.sources.length}
          onClick={() => select("new")}
        >
          <Plus aria-hidden size={14} />
          {t("regressions.create")}
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={!!busy || creating || !cases.length}
          onClick={() => run()}
        >
          <Play aria-hidden size={14} />
          {t("regressions.runAll")}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-danger">
          {t(error)}
        </p>
      )}
      {busy && (
        <p role="status" className="text-muted">
          {t(busy === "run" ? "regressions.running" : "busy")}
        </p>
      )}
      {board && (
        <GovernanceSurface
          heading={t("regressions.title")}
          stats={<span>{t("regressions.capacity", { count: cases.length })}</span>}
          queue={
            <div className="grid min-w-0 gap-2 max-h-48 overflow-y-auto sm:max-h-[45vh]">
              {!cases.length && <p className="text-muted">{t("regressions.empty")}</p>}
              {cases.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  aria-pressed={!creating && chosen?.id === item.id}
                  className="gov-item flex w-full flex-col items-start gap-1 text-left"
                  disabled={!!busy || creating}
                  onClick={() => select(item.id)}
                >
                  <strong>{item.query}</strong>
                  <span className="text-xs">
                    {t(`regressions.${item.expectation}`)} · {t(`regressions.${item.state}`)}
                  </span>
                </button>
              ))}
            </div>
          }
          detail={
            creating ? (
              <RecallCaseForm
                busy={!!busy}
                sources={board.sources}
                cancel={() => {
                  select(undefined);
                  fail(undefined);
                }}
                save={(input) => void send(input)}
              />
            ) : chosen ? (
              <CaseDetail
                key={chosen.id}
                item={chosen}
                current={
                  board.sources.find((pin) => pin.entryId === chosen.source.entryId) ??
                  chosen.source
                }
                busy={!!busy}
                run={() => run(chosen.id)}
                remove={() => void send({ action: "remove", caseId: chosen.id })}
                repair={async () => {
                  if (!chosen.result || chosen.state !== "failed") return;
                  const next = await send({
                    action: "repair",
                    caseId: chosen.id,
                    runId: chosen.result.runId,
                  });
                  if (next?.taskId) repair(next.taskId);
                }}
              />
            ) : (
              <p className="leading-relaxed text-muted">
                {t(board.sources.length ? "regressions.start" : "regressions.noSources")}
              </p>
            )
          }
        />
      )}
    </div>
  );
}

function CaseDetail({
  item,
  current,
  busy,
  run,
  remove,
  repair,
}: {
  item: Case;
  current: Case["source"];
  busy: boolean;
  run: () => void;
  remove: () => void;
  repair: () => Promise<void>;
}) {
  const { t, i18n } = useTranslation("governance");
  const [removing, confirm] = useState(false);
  const { state, result, expectation } = item;
  return (
    <div className="grid min-w-0 gap-2 sm:gap-3">
      <div className="flex flex-wrap justify-between gap-2">
        <h3 className="text-sm font-semibold">{item.query}</h3>
        <strong
          className={
            state === "passed" ? "text-success" : state === "failed" ? "text-danger" : "text-muted"
          }
        >
          {t(`regressions.${state}`)}
        </strong>
      </div>
      {result && (
        <p className="text-xs text-muted">
          {t("regressions.tested", {
            when: new Date(result.testedAt).toLocaleString(i18n.language, {
              dateStyle: "short",
              timeStyle: "short",
            }),
            version: result.version,
            current: current.version,
          })}
        </p>
      )}
      {state === "stale" && <p className="text-warning">{t("regressions.outdated")}</p>}
      {state === "error" && <p role="alert">{t("regressions.retry")}</p>}
      {result && (state === "passed" || state === "failed") ? (
        <RegressionEvidence
          source={{ ...item.source, version: result.version }}
          expectation={expectation}
          hits={result.hits}
        />
      ) : (
        <p>
          {t(`regressions.${expectation}`)} · {t("version", current)}
        </p>
      )}
      {state === "failed" && <p className="text-xs text-muted">{t("regressions.repairHint")}</p>}
      {removing ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-auto">{t("regressions.removeHint")}</span>
          <Button disabled={busy} onClick={() => confirm(false)}>
            {t("regressions.cancel")}
          </Button>
          <Button disabled={busy} onClick={remove}>
            {t("regressions.confirmRemove")}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={busy} className="mr-auto" onClick={() => confirm(true)}>
            {t("regressions.remove")}
          </Button>
          <Button disabled={busy} onClick={run}>
            {t("regressions.run")}
          </Button>
          {state === "failed" && result && (
            <Button disabled={busy} variant="primary" onClick={() => void repair()}>
              {t(item.taskId ? "regressions.open" : "regressions.repair")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
