import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BrandRankPanel } from "./BrandRankPanel";
import { teamCan } from "@agentdesk/shared";
import { Dialog } from "@agentdesk/ui";
import { suggest } from "./dispatch-plan";
import { DispatchBatchEditor } from "./DispatchBatchEditor";
import {
  DispatchOverview,
  DispatchBoard,
  type DispatchAction,
  type TeamDetail,
} from "@agentdesk/shared";
import { teamRequest, TeamHttpError } from "../team-api";
import { DispatchHistory } from "./DispatchHistory";
import "./dispatch.css";

type Props = { token: string; team: TeamDetail; locate: (id: string) => void };
export function TeamDispatchPanel(props: Props) {
  const { t } = useTranslation("team");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn-ghost" onClick={() => setOpen(true)}>
        {t("dispatch.open")}
      </button>
      {teamCan(props.team.room, props.team.me, "testOrder") && (
        <BrandRankPanel team={props.team} token={props.token} />
      )}
      {open && (
        <Dialog
          open
          title={t("dispatch.title")}
          description={t("dispatch.hint")}
          closeLabel={t("page.close")}
          className="dispatch-dialog"
          onOpenChange={setOpen}
        >
          <Assignments
            {...props}
            locate={(id) => {
              setOpen(false);
              props.locate(id);
            }}
          />
        </Dialog>
      )}
    </>
  );
}

function Assignments({ team, token, locate }: Props) {
  const { t } = useTranslation("team");
  const [parallel, setParallel] = useState(false);
  const [question, ask] = useState("");
  const [chosen, choose] = useState("");
  const [destination, target] = useState("");
  const [requestId, renew] = useState(() => crypto.randomUUID());
  const query = useQuery({
    queryKey: ["team", team.room.id, team.me.id, team.room.access?.revision ?? 0, "dispatch"],
    gcTime: 0,
    retry: false,
    refetchInterval: 2500,
    queryFn: async ({ signal }) =>
      DispatchOverview.parse(
        await teamRequest<unknown>("/dispatch?batches=1", token, undefined, signal),
      ),
  });
  const mutation = useMutation({
    mutationFn: async (action: DispatchAction) =>
      DispatchBoard.parse(await teamRequest<unknown>("/dispatch", token, action)),
    retry: false,
    onSuccess: (_, input) => {
      if (input.action === "send" || input.action === "batch") {
        setParallel(false);
        ask("");
        choose("");
        target("");
        renew(crypto.randomUUID());
      }
    },
    onSettled: () => {
      void query.refetch();
    },
  });
  const control = useMutation({
    mutationFn: (action: DispatchAction) => teamRequest<unknown>("/dispatch", token, action),
    retry: false,
    onSettled: () => {
      void query.refetch();
    },
  });
  const board = query.data;
  if (query.isError || !board)
    return <p role="status">{t(query.isError ? "dispatch.error" : "dispatch.loading")}</p>;
  const busy = mutation.isPending;
  const suggested = suggest(question, board.briefs);
  const ref = (b: Pick<DispatchBoard["briefs"][number], "id" | "version">) =>
    b.id + "." + b.version;
  const brief = chosen ? board.briefs.find((b) => ref(b) === chosen) : suggested;
  const evidence = brief && { id: brief.id, version: brief.version };
  const cloud = board.cloud;
  const allowed = cloud?.authorized && brief && ref(brief) === ref(cloud.authorized);
  const cloudAvailable = cloud && allowed && board.memberRemaining > 0 && board.roomRemaining > 0;
  const cloudId = cloud?.key + "." + board.revision;
  const isCloud = destination === cloudId;
  const ready =
    question.trim() &&
    brief &&
    (isCloud ? cloudAvailable : board.listeners.some((l) => l.id === destination));
  const send = mutation.mutate;
  const error = mutation.error ?? control.error;
  return (
    <div className="dispatch-layout">
      <section className="dispatch-compose">
        {parallel ? (
          <DispatchBatchEditor
            board={board}
            question={question}
            busy={busy}
            back={() => setParallel(false)}
            send={send}
          />
        ) : (
          <>
            <label>
              {t("dispatch.question")}
              <textarea
                disabled={busy}
                maxLength={500}
                rows={3}
                placeholder={t("dispatch.placeholder")}
                value={question}
                onChange={(e) => {
                  ask(e.target.value);
                  renew(crypto.randomUUID());
                }}
              />
            </label>
            <button disabled={busy || !question.trim()} onClick={() => setParallel(true)}>
              {t("batch.split")}
            </button>
            <label>
              {t("dispatch.evidence")}
              <select
                disabled={busy}
                value={brief ? ref(brief) : ""}
                onChange={(e) => {
                  choose(e.target.value);
                  renew(crypto.randomUUID());
                }}
              >
                <option value="">{t("dispatch.choose")}</option>
                {board.briefs.map((b) => (
                  <option value={ref(b)} key={ref(b)}>
                    {suggested === b ? t("dispatch.match") + " · " : ""}
                    {b.title} · {t("impact.version", { version: b.version })}
                  </option>
                ))}
              </select>
            </label>
            {!board.briefs.length && <small>{t("dispatch.empty")}</small>}
            {brief && <pre>{brief.excerpt}</pre>}
            <label>
              {t("dispatch.target")}
              <select
                disabled={busy}
                value={destination}
                onChange={(e) => {
                  target(e.target.value);
                  renew(crypto.randomUUID());
                }}
              >
                <option value="">{t("dispatch.pick")}</option>
                {board.listeners.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} · {l.id.slice(0, 6)}
                  </option>
                ))}
                {cloud && (
                  <option value={cloudId} disabled={!cloudAvailable}>
                    {t("dispatch.cloud")} · {cloud.name}
                  </option>
                )}
              </select>
            </label>
            {!board.listeners.length && <small>{t("dispatch.offline")}</small>}
            {destination && <small>{t(isCloud ? "dispatch.private" : "dispatch.public")}</small>}
            <button
              className="dispatch-primary"
              disabled={!ready || busy}
              onClick={() => {
                if (ready && evidence)
                  send({
                    action: "send",
                    requestId,
                    evidence,
                    question,
                    destination:
                      isCloud && cloud
                        ? { kind: "cloud", key: cloud.key, revision: board.revision }
                        : { kind: "listener", connectionId: destination },
                  });
              }}
            >
              {t("dispatch.send")}
            </button>
            {cloud ? (
              <details>
                <summary>
                  {t("dispatch.cloud")} · {cloud.name}
                </summary>
                <p>
                  {t("dispatch.quota", { room: board.roomRemaining, me: board.memberRemaining })}
                </p>
                {team.me.role === "owner" && (
                  <>
                    <small>{t("dispatch.scope")}</small>
                    {!allowed && evidence && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          send({
                            action: "authorize",
                            revision: board.revision,
                            grant: { key: cloud.key, evidence },
                          })
                        }
                      >
                        {t("dispatch.enable")}
                      </button>
                    )}
                    {cloud.authorized && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          send({ action: "authorize", revision: board.revision, grant: null })
                        }
                      >
                        {t("dispatch.disable")}
                      </button>
                    )}
                  </>
                )}
              </details>
            ) : (
              <small>{t("dispatch.missing")}</small>
            )}
          </>
        )}
        {error && (
          <p role="alert">
            {t(
              error instanceof TeamHttpError && error.serverMessage === "TEAM_DISPATCH_UNSAFE"
                ? "dispatch.unsafe"
                : "dispatch.error",
            )}
          </p>
        )}
      </section>
      <DispatchHistory
        board={board}
        team={team}
        locate={locate}
        busy={control.isPending}
        send={control.mutate}
      />
    </div>
  );
}
