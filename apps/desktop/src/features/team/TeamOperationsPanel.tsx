import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  TeamOperationPage,
  type TeamDetail,
  type TeamOperationAction,
  type TeamOperationInput,
} from "@agentdesk/shared";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { TeamOperationCard } from "./TeamOperationCard";
import { TeamOperationsHandoffSummary } from "./TeamOperationsHandoffSummary";
import { TeamImageRecordField } from "./TeamImageRecordField";
import { teamErrorMessage, teamRequest } from "./team-api";

export function TeamOperationsPanel({
  detail,
  token,
  source,
  clearSource,
  onLocateSource,
  onChanged,
}: {
  detail: TeamDetail;
  token: string;
  source: TeamDetail["messages"][number] | undefined;
  clearSource: () => void;
  onLocateSource: (messageId: string) => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation("team");
  const client = useQueryClient();
  const [cursor, setCursor] = useState<{ before: string; sourceMessageId?: string }>();
  const sourceMessageId = source?.id;
  const before = cursor?.sourceMessageId === sourceMessageId ? cursor?.before : undefined;
  const [value, setValue] = useState("");
  const [recordId, setRecordId] = useState("");
  const [sourceTaskId, setSourceTaskId] = useState("");
  const [tool, setTool] = useState<TeamOperationInput["tool"]>("project.goal.update");
  const pendingInput = useRef<TeamOperationInput | undefined>(undefined);
  const recoveryRequestIds = useRef(new Map<string, string>());
  const key = ["team", detail.room.id, detail.me.id, "operations"];
  const list = useQuery({
    queryKey: [...key, sourceMessageId ?? "all", before ?? "latest"],
    queryFn: async ({ signal }) => {
      const query = new URLSearchParams();
      if (before) query.set("before", before);
      if (sourceMessageId) query.set("sourceMessageId", sourceMessageId);
      const path = query.size ? `/operations?${query}` : "/operations";
      return TeamOperationPage.parse(await teamRequest<unknown>(path, token, undefined, signal));
    },
    refetchInterval: 4000,
    retry: false,
  });
  const request = useMutation({
    mutationFn: (body: TeamOperationInput) => teamRequest("/operations", token, body),
    onSuccess: () => {
      pendingInput.current = undefined;
      setValue("");
      setRecordId("");
      setSourceTaskId("");
      setCursor(undefined);
      void client.invalidateQueries({ queryKey: key });
    },
  });
  const action = useMutation({
    mutationFn: ({ id, action }: { id: string; action: TeamOperationAction["action"] }) =>
      teamRequest(`/operations/${id}/action`, token, { action }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: key });
      onChanged();
    },
  });
  const restore = useMutation({
    mutationFn: (operationId: string) => {
      const requestId = recoveryRequestIds.current.get(operationId) ?? crypto.randomUUID();
      recoveryRequestIds.current.set(operationId, requestId);
      return teamRequest(`/operations/${operationId}/restore`, token, { requestId });
    },
    onSuccess: (_, operationId) => {
      recoveryRequestIds.current.delete(operationId);
      setCursor(undefined);
    },
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  const error = request.error ?? action.error ?? restore.error ?? list.error;
  const imageConnector = list.data?.imageConnector;
  const nextBefore = list.data?.nextBefore;
  // Older team servers may ignore the message query parameter.
  const operations = list.data?.items.filter(
    (operation) => !sourceMessageId || operation.sourceMessageId === sourceMessageId,
  );
  const isImage = tool === "record.image.update";
  const handoffTasks = detail.tasks.filter(
    (task) => task.kind === "integrate" && task.status === "approved" && task.operationsHandoff,
  );
  const selectedHandoff = handoffTasks.find((task) => task.id === sourceTaskId)?.operationsHandoff;
  const handoffTaskId = selectedHandoff ? sourceTaskId : undefined;
  return (
    <section className="team-operations team-tasks" aria-label={t("operations.ariaLabel")}>
      {source ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <h3 className="text-sm font-medium">{t("operations.sourceRecords")}</h3>
            <p className="team-muted">
              {t("operations.sourceMessage", { content: source.content.slice(0, 120) })}
            </p>
          </div>
          <button
            className="cc-text-button"
            type="button"
            onClick={() => {
              setCursor(undefined);
              clearSource();
            }}
            disabled={request.isPending}
          >
            {t("operations.viewAll")}
          </button>
        </div>
      ) : null}
      <form
        className="cc-modal-form team-operation-form"
        onSubmit={(event) => {
          event.preventDefault();
          const next = value.trim();
          if (!next || request.isPending || (isImage && (!imageConnector || !recordId.trim())))
            return;
          const targetId = recordId.trim();
          const previous = pendingInput.current;
          const shared = {
            requestId: crypto.randomUUID(),
            value: next,
            sourceMessageId: source?.id,
          };
          const same =
            previous?.tool === tool &&
            previous.value === next &&
            previous.sourceMessageId === source?.id &&
            (previous.tool !== "record.image.update" ||
              (previous.targetId === targetId && previous.sourceTaskId === handoffTaskId));
          const input: TeamOperationInput = same
            ? previous
            : isImage
              ? { ...shared, tool, targetId, sourceTaskId: handoffTaskId }
              : { ...shared, tool };
          pendingInput.current = input;
          request.mutate(input);
        }}
      >
        {imageConnector ? (
          <label className="cc-field">
            {t("operations.operationType")}
            <select
              value={tool}
              disabled={request.isPending}
              onChange={(event) => {
                setTool(
                  event.currentTarget.value === "record.image.update"
                    ? "record.image.update"
                    : "project.goal.update",
                );
                setValue("");
                setRecordId("");
                setSourceTaskId("");
              }}
            >
              <option value="project.goal.update">{t("operations.updateGoal")}</option>
              <option value="record.image.update">
                {t("operations.updateImage", { name: imageConnector.name })}
              </option>
            </select>
          </label>
        ) : null}
        {isImage ? (
          <>
            {handoffTasks.length > 0 ? (
              <label className="cc-field">
                {t("operations.handoffSource")}
                <select
                  value={handoffTaskId ?? ""}
                  disabled={request.isPending}
                  onChange={(event) => setSourceTaskId(event.currentTarget.value)}
                >
                  <option value="">{t("operations.standalone")}</option>
                  {handoffTasks.map((task) => (
                    <option key={task.id} value={task.id}>
                      {task.title}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {selectedHandoff ? <TeamOperationsHandoffSummary handoff={selectedHandoff} /> : null}
            <TeamImageRecordField
              roomId={detail.room.id}
              memberId={detail.me.id}
              token={token}
              searchByName={imageConnector?.searchByName === true}
              value={recordId}
              disabled={request.isPending}
              onChange={setRecordId}
            />
            <label className="cc-field">
              {t("operations.newImageUrl")}
              <input
                type="url"
                required
                maxLength={2000}
                value={value}
                disabled={request.isPending}
                onChange={(event) => setValue(event.currentTarget.value)}
              />
            </label>
          </>
        ) : (
          <label className="cc-field">
            {t("operations.newGoal")}
            <textarea
              required
              rows={3}
              maxLength={12000}
              value={value}
              disabled={request.isPending}
              onChange={(event) => setValue(event.currentTarget.value)}
            />
          </label>
        )}
        <button
          className="cc-primary"
          disabled={
            request.isPending || !value.trim() || (isImage && (!recordId.trim() || !imageConnector))
          }
        >
          {t("operations.submitPreview")}
        </button>
      </form>
      {error ? <p role="alert">{teamErrorMessage(error, t("error"))}</p> : null}
      {operations?.length === 0 ? (
        <p className="team-muted">
          {source ? t("operations.emptyForMessage") : t("operations.empty")}
        </p>
      ) : null}
      {operations?.map((operation) => (
        <TeamOperationCard
          key={operation.id}
          operation={operation}
          detail={detail}
          busy={action.isPending || restore.isPending}
          onLocateSource={onLocateSource}
          act={(next) => action.mutate({ id: operation.id, action: next })}
          restore={
            list.data?.restorableImageOperationIds?.includes(operation.id)
              ? () => restore.mutate(operation.id)
              : undefined
          }
        />
      ))}
      {before || nextBefore ? (
        <nav className="team-task-controls" aria-label={t("operations.pagination")}>
          {before ? (
            <button onClick={() => setCursor(undefined)}>{t("operations.latest")}</button>
          ) : null}
          {nextBefore ? (
            <button onClick={() => setCursor({ before: nextBefore, sourceMessageId })}>
              {t("operations.earlier")}
            </button>
          ) : null}
        </nav>
      ) : null}
    </section>
  );
}
