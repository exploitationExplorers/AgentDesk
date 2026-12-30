import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRight, GripVertical, Lock, ShieldCheck } from "lucide-react";
import { Dialog } from "@agentdesk/ui";
import {
  TeamOrderPreviewDetail,
  TeamOperationPage,
  RankReviewBoard,
  type TeamOperation,
  type TeamDetail,
  type TeamOperationInput,
  type TeamOperationAction,
} from "@agentdesk/shared";
import { teamRequest } from "../team-api";
import { brandRankError } from "./brand-rank-error";
import { NativeOrderReceipt } from "./NativeOrderReceipt";
import { RankAssessmentControls } from "./RankAssessmentControls";
import "./brand-rank.css";

type Props = { team: TeamDetail; token: string };
type Preview = { order: TeamOrderPreviewDetail; requestId: string };

function Shift({ order, restore = false }: { order: TeamOrderPreviewDetail; restore?: boolean }) {
  const { t } = useTranslation("team");
  const {
    beforePosition: before,
    afterPosition: after,
    target: { name },
  } = order;
  const d = before - after;
  return (
    <>
      <div className="rank-shift">
        <GripVertical size={15} />
        <div>
          <b title={name}>{name}</b>
          <span>{t(restore ? "brand.restore" : "brand.test")}</span>
        </div>
        <small>
          #{before}
          <ArrowRight size={12} />
          <b>#{after}</b>
          {!!d && <b className={d > 0 ? "up" : "down"}>{d > 0 ? `↑${d}` : `↓${-d}`}</b>}
        </small>
      </div>
      <small>
        {t("operations.order.valueChange", {
          field: order.orderField,
          before: order.beforeValue,
          after: order.afterValue,
        })}{" "}
        · {order.connectorName}
      </small>
    </>
  );
}

export function BrandRankPanel(props: Props) {
  const { t } = useTranslation("team");
  const [open, toggle] = useState(false);
  return (
    <>
      <button className="btn-ghost rank-launch" onClick={() => toggle(true)}>
        {t("brand.title")}
      </button>
      {open && (
        <Dialog
          open
          onOpenChange={toggle}
          title={t("brand.title")}
          description={t("brand.hint")}
          closeLabel={t("page.close")}
          className="dispatch-dialog"
        >
          <BrandOrders {...props} />
        </Dialog>
      )}
    </>
  );
}

function RankBanner({ limited }: { limited: boolean }) {
  const { t } = useTranslation("team");
  const Icon = limited ? ShieldCheck : Lock;
  return (
    <div className={limited ? "rank-banner limited" : "rank-banner"} role="status">
      <Icon size={16} aria-hidden />
      <span>{t(limited ? "brand.limited" : "brand.readonly")}</span>
    </div>
  );
}

function BrandOrders({ team, token }: Props) {
  const { t } = useTranslation("team");
  const [instruction, edit] = useState("");
  const [preview, show] = useState<Preview>();
  const [cursor, page] = useState<string>();
  const owner = team.me.role === "owner";
  const key = ["team", team.room.id, team.me.id, team.room.access?.revision ?? 0, "rank"];
  const orders = useQuery({
    queryKey: [...key, cursor],
    gcTime: 0,
    refetchInterval: 2500,
    retry: false,
    queryFn: async ({ signal }) =>
      TeamOperationPage.parse(
        await teamRequest<unknown>(
          cursor ? "/operations?before=" + cursor : "/operations",
          token,
          undefined,
          signal,
        ),
      ),
  });
  const reviews = useQuery({
    queryKey: [...key, "assessments"],
    enabled: owner,
    gcTime: 0,
    refetchInterval: 2500,
    retry: false,
    queryFn: async ({ signal }) =>
      RankReviewBoard.parse(
        await teamRequest<unknown>("/dispatch/rank-reviews", token, undefined, signal),
      ),
  });
  const lookup = useMutation({
    mutationFn: async () =>
      TeamOrderPreviewDetail.parse(
        await teamRequest<unknown>("/operations/rank-preview", token, { instruction }),
      ),
    retry: false,
    onSuccess: (order) => show({ order, requestId: crypto.randomUUID() }),
  });
  const mutation = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) =>
      teamRequest<unknown>(path, token, body),
    retry: false,
    onSuccess: (_, request) => {
      if (request.path === "/operations") {
        edit("");
        show(undefined);
      }
      if (request.path === "/operations" || request.path.endsWith("/restore")) page(undefined);
    },
    onSettled: async () => {
      await Promise.all([orders.refetch(), owner && reviews.refetch()]);
    },
  });
  if (!orders.data || orders.isError)
    return <p role="status">{t(orders.isError ? "brand.fail" : "dispatch.loading")}</p>;
  const summary = orders.data.orderConnectors?.find((c) => c.environment === "test" && c.brandRank);
  const canSubmit = !!summary?.enabled && (summary.writable || summary.rankTrial === true);
  const history = orders.data.items.filter((item) => item.preview.order?.rank);
  const busy = lookup.isPending || mutation.isPending;
  const error = lookup.error ?? mutation.error;
  const act = (op: TeamOperation, action: TeamOperationAction["action"]) =>
    mutation.mutate({ path: "/operations/" + op.id + "/action", body: { action } });
  function submit() {
    if (!preview?.order.rank || !canSubmit) return;
    const { order, requestId } = preview;
    const body: TeamOperationInput = {
      requestId,
      tool: "record.order.update",
      environment: "test",
      targetId: order.target.id,
      anchorId: order.anchor.id,
      placement: order.placement,
      rank: order.rank,
    };
    mutation.mutate({ path: "/operations", body });
  }
  return (
    <div className="dispatch-layout">
      <section className="rank-entry">
        <label>
          {t("brand.ask")}
          <input
            maxLength={200}
            disabled={busy || !summary?.enabled}
            placeholder={t("brand.example")}
            value={instruction}
            onChange={(e) => {
              edit(e.target.value);
              show(undefined);
              lookup.reset();
              mutation.reset();
            }}
          />
        </label>
        <button
          disabled={busy || !summary?.enabled || !instruction.trim()}
          onClick={() => {
            show(undefined);
            mutation.reset();
            lookup.mutate();
          }}
        >
          {t("brand.preview")}
        </button>
        {!summary?.enabled ? (
          <small>{t("brand.disabled")}</small>
        ) : !summary.writable ? (
          <RankBanner limited={summary.rankTrial === true} />
        ) : (
          <small>{t(summary.nativeRank ? "brand.nativeRisk" : "brand.risk")}</small>
        )}
        {preview && (
          <>
            <Shift order={preview.order} />
            <p>
              {t("operations.order.anchorSummary", {
                name: preview.order.anchor.name,
                position: preview.order.anchor.position,
                field: preview.order.orderField,
                value: preview.order.anchor.orderValue,
              })}
            </p>
            <button className="dispatch-primary" disabled={!canSubmit || busy} onClick={submit}>
              {t("brand.submit")}
            </button>
          </>
        )}
        {error && <p role="alert">{t(brandRankError(error))}</p>}
      </section>
      <section className="dispatch-history">
        <h3>{t("brand.history")}</h3>
        {!history.length && <small>{t("brand.none")}</small>}
        {history.map((op) => {
          const order = op.preview.order!;
          const readback = op.status === "completed" ? op.execution.orderReadback : undefined;
          const restore = op.preview.restoresOperationId;
          return (
            <article className="rank-card" key={op.id}>
              <header>
                <b>{t(`operations.status.${op.status}`)}</b>
                <small>
                  {team.members.find((m) => m.id === op.requester.memberId)?.name} ·{" "}
                  {new Date(op.requester.at).toLocaleString()}
                </small>
              </header>
              <Shift order={order} restore={!!restore} />
              {readback && (
                <p>
                  {t("brand.receipt", {
                    position: readback.observedPosition,
                    value: readback.observedValue,
                  })}
                </p>
              )}
              {readback?.evidenceSource === "nativeReceipt" && readback.receiptId && (
                <NativeOrderReceipt
                  id={op.id}
                  receiptId={readback.receiptId}
                  owner={owner}
                  token={token}
                />
              )}
              {readback?.evidenceSource === "catalogReadback" && (
                <small>{t("brand.catalogEvidence")}</small>
              )}
              {op.status === "needs_review" && <p>{t("brand.noResult")}</p>}
              <details>
                <summary>{t("brand.audit")}</summary>
                <pre>
                  {[
                    op.id,
                    restore,
                    order.rank?.instruction,
                    "approval" in op && op.approval.at,
                    "execution" in op && op.execution.at,
                    readback?.receiptId,
                  ]
                    .filter(Boolean)
                    .join("\n")}
                </pre>
              </details>
              {owner && reviews.data && !reviews.isError && !restore && (
                <RankAssessmentControls
                  key={op.status}
                  board={reviews.data}
                  operation={op}
                  busy={busy}
                  send={(body) => mutation.mutate({ path: "/dispatch", body })}
                />
              )}
              {owner && reviews.isError && <small role="alert">{t("brand.fail")}</small>}
              {owner && (
                <div className="dispatch-row">
                  {op.status === "pending" && (
                    <>
                      <button disabled={busy || !canSubmit} onClick={() => act(op, "approve")}>
                        {t("operations.approvePreview")}
                      </button>
                      <button disabled={busy} onClick={() => act(op, "reject")}>
                        {t("operations.reject")}
                      </button>
                    </>
                  )}
                  {op.status === "approved" && (
                    <>
                      <button
                        className="dispatch-primary"
                        disabled={busy || !canSubmit}
                        onClick={() => act(op, "execute")}
                      >
                        {t("operations.execute")}
                      </button>
                      <button disabled={busy} onClick={() => act(op, "revoke")}>
                        {t("operations.revoke")}
                      </button>
                    </>
                  )}
                  {(op.status === "needs_review" || op.status === "executing") && (
                    <button disabled={busy} onClick={() => act(op, "verify")}>
                      {t("operations.verify")}
                    </button>
                  )}
                  {canSubmit && orders.data?.restorableOrderOperationIds?.includes(op.id) && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        mutation.mutate({
                          path: "/operations/" + op.id + "/restore",
                          body: { requestId: crypto.randomUUID() },
                        })
                      }
                    >
                      {t("operations.restore")}
                    </button>
                  )}
                </div>
              )}
            </article>
          );
        })}
        {cursor && <button onClick={() => page(undefined)}>{t("operations.latest")}</button>}
        {orders.data.nextBefore && (
          <button onClick={() => page(orders.data?.nextBefore)}>{t("operations.earlier")}</button>
        )}
      </section>
    </div>
  );
}
