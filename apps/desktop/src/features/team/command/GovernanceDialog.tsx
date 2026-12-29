import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCw, ChartNoAxesCombined, ListChecks } from "lucide-react";
import { TeamGovernanceBoard, TeamGovernanceInput, TeamMemoryRecallInput } from "@agentdesk/shared";
import { Button, Dialog, Select } from "@agentdesk/ui";
import { TeamHttpError, teamRequest } from "../team-api";
import { RecallRegressions } from "./RecallRegressions";
import { GovernanceSurface } from "./GovernanceSurface";
import { GovernanceEditor, GovernanceReview } from "./GovernanceRevision";

export type GovernanceFocus = { sampleId: string } | { id: string };
type Scope = TeamGovernanceInput["environment"];
type Failure = "denied" | "changed" | "failed" | "unavailable";
interface Props {
  token: string;
  environment?: Scope;
  focus?: GovernanceFocus;
  close: () => void;
}
export function GovernanceDialog({ token, environment, focus, close }: Props) {
  const { t } = useTranslation("governance");
  const [scope, setScope] = useState(environment);
  const [session] = useState(token);
  const [library, open] = useState(false);
  const [target, setTarget] = useState(focus);
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={t("title")}
      closeLabel={t("close")}
      description={t("subtitle")}
      className="w-[min(1030px,96vw)]"
    >
      {session === token ? (
        <div className="space-y-3 text-[13px] [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center gap-2">
            <Select
              className="w-fit"
              aria-label={t("scope")}
              value={scope ?? ""}
              onChange={(event) => {
                setTarget(undefined);
                setScope(
                  event.target.value
                    ? TeamMemoryRecallInput.shape.environment.parse(event.target.value)
                    : undefined,
                );
              }}
            >
              <option value="">{t("general")}</option>
              {(["development", "test", "production"] as const).map((value) => (
                <option key={value} value={value}>
                  {t(value)}
                </option>
              ))}
            </Select>

            <div className="ml-auto inline-flex gap-1 rounded-xl bg-brand/5 p-1">
              <Button
                size="sm"
                aria-pressed={!library}
                variant={library ? "ghost" : "primary"}
                onClick={() => open(false)}
              >
                <ListChecks size={15} aria-hidden />
                {t("queue")}
              </Button>
              <Button
                size="sm"
                aria-pressed={library}
                variant={library ? "primary" : "ghost"}
                onClick={() => open(true)}
              >
                <ChartNoAxesCombined size={15} aria-hidden />
                {t("regressions.title")}
              </Button>
            </div>
          </div>
          {library ? (
            <RecallRegressions
              key={scope ?? "general"}
              scope={scope}
              token={token}
              repair={(id) => {
                setTarget({ id });
                open(false);
              }}
            />
          ) : (
            <GovernanceQueue
              key={scope ?? "general"}
              scope={scope}
              token={token}
              focus={target}
              library={() => open(true)}
            />
          )}
        </div>
      ) : (
        <p role="alert">{t("denied")}</p>
      )}
    </Dialog>
  );
}

function GovernanceQueue({
  token,
  scope,
  focus,
  library,
}: Pick<Props, "token" | "focus"> & { scope: Scope; library: () => void }) {
  const { t } = useTranslation("governance");
  const [board, show] = useState<TeamGovernanceBoard>();
  const [selection, select] = useState<string>();
  const [error, fail] = useState<Failure>();
  const [busy, wait] = useState<"generating" | "busy">();
  const controller = useRef<AbortController | null>(null);
  const send = useCallback(
    async (input: TeamGovernanceInput) => {
      if (controller.current) return;
      const operation = new AbortController();
      controller.current = operation;
      const generating = input.action === "preview" && input.generate;
      wait(generating ? "generating" : "busy");
      fail(undefined);
      try {
        const body = TeamGovernanceInput.parse({
          ...input,
          environment: scope,
          withRegressions: true,
        });
        const result = TeamGovernanceBoard.parse(
          await teamRequest<unknown>("/memory/governance", token, body, operation.signal),
        );
        if (operation.signal.aborted) return;
        show(result);
        if (input.action === "list") {
          const match =
            focus &&
            ("id" in focus
              ? (item: TeamGovernanceBoard["tasks"][number]) => item.id === focus.id
              : (item: TeamGovernanceBoard["tasks"][number]) => item.sampleId === focus.sampleId);
          select(
            match
              ? (result.tasks.find(match)?.id ??
                  result.proposals.find((item) => match(item.task))?.proposalId)
              : (result.tasks[0]?.id ?? result.proposals[0]?.proposalId),
          );
        } else if (input.action === "submit") {
          select(
            result.proposals.find((item) => item.task.id === input.id && item.state === "pending")
              ?.proposalId,
          );
        }
        return result;
      } catch (cause) {
        if (operation.signal.aborted) return;
        const status = cause instanceof TeamHttpError ? cause.status : 0;
        if (generating && (status === 502 || status === 503)) {
          fail("unavailable");
        } else {
          show(undefined);
          fail(status === 403 || status === 401 ? "denied" : status === 409 ? "changed" : "failed");
        }
      } finally {
        if (controller.current === operation) {
          controller.current = null;
          wait(undefined);
        }
      }
    },
    [token, scope, focus],
  );
  useEffect(() => {
    void send({ action: "list" });
    return () => {
      controller.current?.abort();
      controller.current = null;
    };
  }, [send]);
  const tasks = board?.tasks ?? [];
  const proposals = board?.proposals ?? [];
  const chosen = tasks.find((item) => item.id === selection);
  const review = proposals.find((item) => item.proposalId === selection);
  const pending = proposals.filter((item) => item.state === "pending").length;
  return (
    <div className="space-y-3 text-[13px] [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          className="ml-auto"
          size="sm"
          disabled={!!busy}
          onClick={() => {
            show(undefined);
            void send({ action: "list" });
          }}
        >
          <RefreshCw aria-hidden size={14} />
          {t("reload")}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-danger">
          {t(error)}
        </p>
      )}
      {busy && (
        <p role="status" className="text-muted">
          {t(busy)}
        </p>
      )}
      {board && (
        <GovernanceSurface
          heading={t("heading")}
          stats={
            <span>
              {t("pendingCount", { count: tasks.length })} · {t("reviewCount", { count: pending })}
            </span>
          }
          queue={
            <div className="grid min-w-0 gap-2 max-h-48 overflow-y-auto sm:max-h-[53vh]">
              <h3 className="font-semibold">{t("queue")}</h3>
              {tasks.map((task) => (
                <button
                  type="button"
                  className="gov-item flex w-full flex-col items-start gap-1 text-left"
                  key={task.id}
                  disabled={!!busy}
                  aria-pressed={task.id === selection}
                  onClick={() => select(task.id)}
                >
                  <strong>{t(`kind.${task.kind}`)}</strong>
                  {task.regression && <span>{task.regression.query}</span>}
                  <span className="text-xs">
                    {task.sources.map((pin) => t("version", pin)).join(" · ") || t("new")}
                  </span>
                </button>
              ))}
              {proposals.length > 0 && <h3 className="mt-2 font-semibold">{t("proposals")}</h3>}
              {proposals.map((item) => (
                <button
                  type="button"
                  className="gov-item flex w-full flex-col items-start gap-1 text-left"
                  key={item.proposalId}
                  disabled={!!busy}
                  aria-pressed={item.proposalId === selection}
                  onClick={() => select(item.proposalId)}
                >
                  <strong>{item.draft.title}</strong>
                  <span className="text-xs">
                    {t(`kind.${item.task.kind}`)} · {t(`state.${item.state}`)}
                  </span>
                </button>
              ))}
            </div>
          }
          detail={
            chosen ? (
              <GovernanceEditor key={chosen.id} task={chosen} busy={!!busy} send={send} />
            ) : review ? (
              <GovernanceReview
                key={review.proposalId}
                item={review}
                owner={board.owner}
                library={library}
                busy={!!busy}
                send={send}
              />
            ) : (
              <p role="status" className="text-muted">
                {t(focus ? "gone" : "empty")}
              </p>
            )
          }
        />
      )}
    </div>
  );
}
